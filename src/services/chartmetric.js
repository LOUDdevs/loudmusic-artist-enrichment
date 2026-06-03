'use strict';

/**
 * Chartmetric API client.
 * Auth: POST /api/token with {"refreshtoken": "..."} to get access token; use it as Bearer for all other requests.
 * CHARTMETRIC_LIVE_API_KEY or CHARTMETRIC_REFRESH_TOKEN supplies the refreshtoken.
 * Endpoints: GET /api/artist/spotify/:id/get-ids, GET /api/artist/:id, GET /api/artist/:id/urls
 */

const axios = require('axios');
const { config } = require('../config');
const { createRateLimitedQueue, withRetry } = require('../rateLimit');

const queue = createRateLimitedQueue('chartmetric', { concurrency: 1, intervalCap: 2, interval: 1000 });

let cachedToken = null;
let tokenExpiresAt = 0;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) return cachedToken;
  const refreshToken = config.chartmetric.refreshToken;
  if (!refreshToken) throw new Error('Chartmetric: no refresh token or API key configured');
  const fn = async () => {
    const res = await axios.post(
      `${config.chartmetric.baseUrl}/api/token`,
      { refreshtoken: refreshToken },
      { headers: { 'Content-Type': 'application/json' }, timeout: 10000 }
    );
    const data = res.data?.obj ?? res.data;
    const token = data?.token ?? data?.access_token;
    const expiresIn = (data?.expires_in ?? 3600) * 1000;
    if (!token) throw new Error('Chartmetric: no token in response');
    cachedToken = token;
    tokenExpiresAt = Date.now() + expiresIn;
    return token;
  };
  return withRetry(fn);
}

async function resolveSpotifyId(spotifyId) {
  if (!spotifyId) return null;
  const token = await getToken();
  const baseUrl = config.chartmetric.baseUrl;
  const url = `${baseUrl}/api/artist/spotify/${spotifyId}/get-ids`;
  const fn = async () => {
    try {
      const res = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000,
        params: { aggregate: true },
      });
      const data = res.data?.obj ?? res.data;
      const first = Array.isArray(data) ? data[0] : data;
      if (!first) return null;
      const cmId = first.chartmetric_id ?? first.cm_artist ?? null;
      return Array.isArray(cmId) ? cmId[0] : cmId;
    } catch (err) {
      const status = err.response?.status;
      const body = err.response?.data;
      console.error('[Chartmetric resolveSpotifyId]', {
        spotifyId,
        url,
        status,
        responseBody: typeof body === 'object' ? JSON.stringify(body) : body,
        message: err.message,
      });
      throw err;
    }
  };
  return queue.add(() => withRetry(fn));
}

async function getArtistMetadata(chartmetricId) {
  if (!chartmetricId) return null;
  const token = await getToken();
  const baseUrl = config.chartmetric.baseUrl;
  const fn = async () => {
    const res = await axios.get(`${baseUrl}/api/artist/${chartmetricId}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10000,
    });
    return res.data?.obj ?? res.data ?? null;
  };
  return queue.add(() => withRetry(fn));
}

/**
 * Get artist URLs. Returns parsed social map and full API response for storage.
 * @returns {Promise<{ social: object | null, rawResponse: any } | null>}
 */
async function getArtistUrls(chartmetricId) {
  if (!chartmetricId) return null;
  const token = await getToken();
  const baseUrl = config.chartmetric.baseUrl;
  const fn = async () => {
    const res = await axios.get(`${baseUrl}/api/artist/${chartmetricId}/urls`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10000,
    });
    const rawResponse = res.data;
    const data = res.data?.obj ?? res.data;
    const list = Array.isArray(data) ? data : [];
    const social = {};
    for (const item of list) {
      const domain = (item?.domain || '').toLowerCase();
      const url = Array.isArray(item?.url) ? item.url[0] : item?.url;
      if (!url) continue;
      if (domain === 'instagram') social.instagram = url;
      else if (domain === 'twitter' || domain === 'x') social.twitter = url;
      else if (domain === 'tiktok') social.tiktok = url;
      else if (domain === 'facebook') social.facebook = url;
      else if (domain === 'youtube') social.youtube = url;
    }
    return {
      social: Object.keys(social).length ? social : null,
      rawResponse,
    };
  };
  return queue.add(() => withRetry(fn));
}

/**
 * Enrich by chartmetric_id: metadata + URLs. If only spotifyId provided, resolve cmid first.
 * @param {{ chartmetric_id?: string, spotify_id?: string }} ids
 * @returns {Promise<{ name?, image_url?, genres?, social_urls?, chartmetric_id?, spotify_id?, raw } | null>}
 */
async function enrich(ids) {
  let cmId = ids.chartmetric_id;
  const spotifyId = ids.spotify_id;
  if (!cmId && spotifyId) cmId = await resolveSpotifyId(spotifyId);
  if (!cmId) return null;
  const [meta, urlResult] = await Promise.all([
    getArtistMetadata(cmId),
    getArtistUrls(cmId),
  ]);
  const urls = urlResult?.social ?? null;
  const raw = {
    metadata: meta,
    urls,
    urls_api_response: urlResult?.rawResponse ?? null,
  };
  const imageUrl =
    meta?.image_url ?? meta?.image ?? meta?.picture ?? meta?.images?.[0]?.url ?? null;
  let genres = [];
  if (Array.isArray(meta?.genres)) genres = meta.genres;
  else if (meta?.genres?.primary?.name) genres = [meta.genres.primary.name];
  else if (meta?.genre) genres = [meta.genre];
  const social = urls || meta?.social_urls || meta?.urls || {};
  const careerStage = meta?.career_status?.stage ?? meta?.career_stage ?? meta?.careerStage ?? null;
  return {
    name: meta?.name ?? null,
    image_url: imageUrl,
    genres: genres.length ? genres : null,
    social_urls: typeof social === 'object' && Object.keys(social).length ? social : null,
    chartmetric_id: cmId,
    spotify_id: meta?.spotify_id ?? meta?.spotifyId ?? spotifyId ?? null,
    career_stage: careerStage,
    country: meta?.code2 ?? meta?.country ?? meta?.country_code ?? null,
    raw,
  };
}

module.exports = {
  getToken,
  resolveSpotifyId,
  getArtistMetadata,
  getArtistUrls,
  enrich,
};
