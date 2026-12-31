'use strict';

const axios = require('axios');
const { Pool } = require('pg');
const { config } = require('../config');
const { log } = require('../logger');

const TIMEOUT_MS = 15000;

/**
 * Build payload for Supabase artists table (matches local schema, adds timestamps).
 * Strips undefined so PostgREST accepts the payload.
 */
function buildSupabasePayload(normalized) {
  const now = new Date().toISOString();
  const row = {
    spotify_id: normalized.spotify_id ?? null,
    chartmetric_id: normalized.chartmetric_id != null ? String(normalized.chartmetric_id) : null,
    name: normalized.name ?? null,
    image_url: normalized.image_url ?? null,
    genres: Array.isArray(normalized.genres) ? normalized.genres : [],
    genres_text: (() => {
      const g = normalized.genres;
      if (Array.isArray(g) && g.length) return g.join(', ');
      if (typeof g === 'string' && g) return g;
      return null;
    })(),
    popularity: normalized.popularity ?? null,
    followers: normalized.followers ?? null,
    social_tiktok: (normalized.social_urls && normalized.social_urls.tiktok) || null,
    social_spotify: (normalized.social_urls && normalized.social_urls.spotify) || null,
    social_twitter: (normalized.social_urls && normalized.social_urls.twitter) || null,
    social_youtube: (normalized.social_urls && normalized.social_urls.youtube) || null,
    social_facebook: (normalized.social_urls && normalized.social_urls.facebook) || null,
    social_instagram: (normalized.social_urls && normalized.social_urls.instagram) || null,
    career_stage: normalized.career_stage ?? null,
    country: normalized.country ?? null,
    home_city: normalized.home_city ?? null,
    bio: normalized.bio ?? null,
    web_url: normalized.web_url ?? null,
    full_data: normalized.full_data && typeof normalized.full_data === 'object' ? normalized.full_data : {},
    contact_bio: (normalized.contact_data && normalized.contact_data.bio) || null,
    contact_instagram_url: (normalized.contact_data && normalized.contact_data.instagram_url) || null,
    contact_instagram_username: (normalized.contact_data && normalized.contact_data.instagram_username) || null,
    contact_email: (normalized.contact_data && normalized.contact_data.email) || null,
    contact_website: (normalized.contact_data && normalized.contact_data.website) || null,
    last_album_name: normalized.last_album_name ?? null,
    last_album_release_date: normalized.last_album_release_date ?? null,
    last_album_spotify_id: normalized.last_album_spotify_id ?? null,
    last_album_url: normalized.last_album_url ?? null,
    last_single_name: normalized.last_single_name ?? null,
    last_single_release_date: normalized.last_single_release_date ?? null,
    last_single_spotify_id: normalized.last_single_spotify_id ?? null,
    last_single_url: normalized.last_single_url ?? null,
    enhanced_at: now,
    updated_at: now,
  };
  return row;
}

const pools = new Map();
function poolFor(dest) {
  if (!pools.has(dest.connectionString)) {
    // Through the Cloud SQL Auth Proxy on the worker host the hop is plain TCP (the proxy encrypts to Cloud SQL), so
    // sslmode=disable in the URL must turn TLS off; any other target is assumed to be a direct TLS connection.
    const noTls = /[?&]sslmode=disable(&|$)/.test(dest.connectionString);
    pools.set(dest.connectionString, new Pool({ connectionString: dest.connectionString, max: 3, connectionTimeoutMillis: TIMEOUT_MS, ssl: noTls ? false : { rejectUnauthorized: false } }));
  }
  return pools.get(dest.connectionString);
}

/** Upsert one artist into Postgres on the same conflict key the REST path used. Returns whether the row reads back. */
async function pushToPostgres(dest, normalized) {
  const row = buildSupabasePayload(normalized);
  const conflictKey = normalized.spotify_id ? 'spotify_id' : 'chartmetric_id';
  const cols = Object.keys(row);
  // genres and full_data are jsonb; node-pg would send a JS array as a Postgres array literal, which jsonb rejects.
  const vals = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  const ph = cols.map((_, i) => `$${i + 1}`);
  const set = cols.filter((c) => c !== conflictKey).map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ');
  const q = `INSERT INTO public."${dest.table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${ph.join(', ')}) ON CONFLICT ("${conflictKey}") DO UPDATE SET ${set}`;
  const pool = poolFor(dest);
  await pool.query(q, vals);
  const val = normalized.spotify_id || String(normalized.chartmetric_id || '');
  const chk = await pool.query(`SELECT 1 FROM public."${dest.table}" WHERE "${conflictKey}" = $1`, [val]);
  return chk.rowCount > 0;
}

/**
 * Push normalized artist payload to each configured CRM destination.
 * One failing destination does not block others; each attempt is logged.
 * Supabase destinations use upsert (merge-duplicates) on spotify_id or chartmetric_id.
 * @param {object} normalized - Normalized artist (spotify_id, chartmetric_id, name, ...)
 * @returns {Promise<{ pushed: number, failed: number, errors: Array<{ url: string, message: string, status?: number, detail?: string }> }>}
 */
async function pushArtist(normalized) {
  const destinations = config.crmDestinations || [];
  const enabled = destinations.filter((d) => d.enabled !== false);
  const result = { pushed: 0, failed: 0, errors: [], verified: null };
  if (enabled.length === 0) return result;

  const artistId = normalized.spotify_id || normalized.chartmetric_id || 'unknown';

  for (const dest of enabled) {
    try {
      if (dest.pg) {
        const ok = await pushToPostgres(dest, normalized);
        result.pushed++;
        result.verified = ok;
        log('crm_push_ok', { url: dest.url, status: 'pg', artist_id: artistId, verified: ok });
        continue;
      }
      let data = normalized;
      let headers = { ...(dest.headers || { 'Content-Type': 'application/json' }) };

      let url = dest.url;
      if (dest.supabase) {
        data = buildSupabasePayload(normalized);
        const conflictKey = normalized.spotify_id ? 'spotify_id' : 'chartmetric_id';
        const sep = dest.url.includes('?') ? '&' : '?';
        url = `${dest.url}${sep}on_conflict=${conflictKey}`;
        headers = {
          ...headers,
          Prefer: 'return=minimal, resolution=merge-duplicates',
        };
      }

      const res = await axios({
        method: dest.method || 'POST',
        url,
        headers,
        data,
        timeout: TIMEOUT_MS,
      });
      result.pushed++;
      let verified = null;
      if (dest.supabase && (res.status === 200 || res.status === 201)) {
        const key = normalized.spotify_id ? 'spotify_id' : 'chartmetric_id';
        const val = normalized.spotify_id || String(normalized.chartmetric_id || '');
        const getUrl = `${dest.url.replace(/\?.*/, '')}?${key}=eq.${encodeURIComponent(val)}`;
        try {
          const getRes = await axios({ method: 'GET', url: getUrl, headers, timeout: 5000 });
          const rows = Array.isArray(getRes.data) ? getRes.data : [];
          verified = rows.length > 0;
          if (!verified) {
            log('crm_push_unverified', { url: dest.url, artist_id: artistId, hint: 'Row not visible after insert (check RLS)' });
          }
        } catch (_) {
          verified = false;
        }
      }
      if (verified !== null) result.verified = verified;
      log('crm_push_ok', {
        url: dest.url,
        status: res.status,
        artist_id: artistId,
        verified: verified ?? undefined,
      });
    } catch (err) {
      result.failed++;
      const status = err.response?.status;
      const body = err.response?.data;
      const detail = body?.message ?? body?.details ?? (typeof body === 'string' ? body : JSON.stringify(body || ''));
      log('crm_push_fail', {
        url: dest.url,
        status: status ?? null,
        message: err.message,
        artist_id: artistId,
        detail: detail || undefined,
      });
      result.errors.push({
        url: dest.url,
        message: err.message,
        status: status ?? undefined,
        detail: detail || undefined,
      });
    }
  }
  return result;
}

module.exports = { pushArtist };
