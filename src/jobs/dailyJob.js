'use strict';

const PQueueModule = require('p-queue');
const PQueue = PQueueModule.default || PQueueModule;
const { config } = require('../config');
const { log } = require('../logger');
const baseApi = require('../services/baseApi');
const chartmetric = require('../services/chartmetric');
const soundcharts = require('../services/soundcharts');
const spotify = require('../services/spotify');
const socialScraper = require('../services/socialScraper');
const { normalize } = require('../normalizer');
const { upsertArtist } = require('../db/queries');
const crmPush = require('../services/crmPush');
const { getDailyJobDefaults } = require('../config/dashboardStore');

const jobQueue = new PQueue({ concurrency: config.concurrency });

let lastRunStatus = null;

/**
 * Run the daily enrichment job.
 * @param {{ dryRun?: boolean }} opts
 * @returns {Promise<{ fetched: number, enriched: number, upserted: number, failed: number, errors: Array<{ artist_id?: string, message: string }>, artists?: Array<object> }>}
 */
async function run(opts = {}) {
  const dryRun = opts.dryRun ?? config.dryRun;
  const startTime = Date.now();
  const jobId = `job-${startTime}`;
  const stats = { fetched: 0, enriched: 0, upserted: 0, failed: 0, errors: [] };
  const artists = [];

  log('job_start', { job_id: jobId, dry_run: dryRun });

  const defaults = getDailyJobDefaults();
  const anrOpts = {
    limit: opts.limit ?? defaults.limit,
    country: opts.country ?? defaults.country,
    recentReleaseWithin: opts.recentReleaseWithin ?? defaults.recentReleaseWithin ?? undefined,
    latestReleaseWithin: opts.latestReleaseWithin ?? defaults.latestReleaseWithin ?? undefined,
    maxSpotifyFollowers: opts.maxSpotifyFollowers ?? defaults.maxSpotifyFollowers ?? undefined,
    sortBy: opts.sortBy ?? defaults.sortBy,
    sortOrderDesc: opts.sortOrderDesc ?? defaults.sortOrderDesc,
    offset: opts.offset ?? defaults.offset ?? 0,
    tagIds: opts.tagIds ?? defaults.tagIds ?? undefined,
    useListFilter: opts.useListFilter ?? defaults.useListFilter ?? false,
    filterMin: opts.filterMin ?? defaults.filterMin ?? undefined,
    filterMax: opts.filterMax ?? defaults.filterMax ?? undefined,
  };

  const useListFilter = anrOpts.useListFilter || (anrOpts.filterMin != null) || (anrOpts.filterMax != null);

  let baseList = [];
  try {
    baseList = useListFilter
      ? await baseApi.getArtistListFilter(anrOpts)
      : await baseApi.getAnrArtists(anrOpts);
  } catch (err) {
    log('job_error', { job_id: jobId, phase: 'fetch_base', message: err.message });
    stats.errors.push({ message: `Fetch base list: ${err.message}` });
    return stats;
  }

  stats.fetched = baseList.length;
  if (baseList.length === 0) {
    log('job_end', { job_id: jobId, ...stats });
    return dryRun ? { ...stats, artists: [] } : stats;
  }

  const artistTasks = baseList.map((baseArtist) =>
    jobQueue.add(async () => {
      const artistId = baseArtist.spotify_id || baseArtist.chartmetric_id || 'unknown';
      try {
        const cmResult = await chartmetric.enrich({
          chartmetric_id: baseArtist.chartmetric_id,
          spotify_id: baseArtist.spotify_id,
        });
        const spotifyId = baseArtist.spotify_id || cmResult?.spotify_id;
        let spotifyResult = null;
        let soundchartsResult = null;
        let socialScraperResult = null;
        let latestReleases = null;
        if (spotifyId) {
          const [sp, sc, releases] = await Promise.all([
            spotify.getArtist(spotifyId).catch((e) => ({ __error: e.message })),
            soundcharts.getArtistBySpotifyId(spotifyId).catch((e) => ({ __error: e.message })),
            spotify.getArtistLatestAlbumAndSingle(spotifyId).catch(() => null),
          ]);
          spotifyResult = sp?.__error ? null : sp;
          soundchartsResult = sc?.__error ? null : sc;
          latestReleases = releases;
        }
        const socialUrls = cmResult?.social_urls || baseArtist.social_urls || {};
        const instagramUrl = socialUrls.instagram || socialUrls.Instagram;
        if (instagramUrl) {
          socialScraperResult = await socialScraper.scrapeProfile(instagramUrl).catch((e) => {
            log('artist_fail', { artist_id: artistId, source: 'socialScraper', message: e.message });
            return null;
          });
          if (socialScraperResult?.website && !socialScraperResult.email) {
            const linkEmails = await socialScraper.fetchEmailsFromLinkInBio(socialScraperResult.website).catch(() => []);
            if (linkEmails.length > 0) socialScraperResult.email = linkEmails[0];
          }
        } else {
          log('artist_skip', { artist_id: artistId, reason: 'no_instagram_url' });
        }
        if (!socialScraperResult?.email) {
          const fallbackEmail = await socialScraper.fetchEmailFromCandidateUrls({
            webUrl: cmResult?.web_url ?? baseArtist.web_url ?? null,
            socialUrls: cmResult?.social_urls || baseArtist.social_urls || {},
          }).catch(() => null);
          if (fallbackEmail) {
            if (!socialScraperResult) socialScraperResult = {};
            socialScraperResult.email = fallbackEmail;
          }
        }

        const normalized = normalize({
          chartmetric: cmResult,
          soundcharts: soundchartsResult,
          spotify: spotifyResult,
          socialScraper: socialScraperResult,
          latestAlbum: latestReleases?.latestAlbum ?? null,
          latestSingle: latestReleases?.latestSingle ?? null,
          spotify_id: spotifyId || undefined,
          chartmetric_id: baseArtist.chartmetric_id || cmResult?.chartmetric_id,
        });

        if (!normalized.spotify_id && !normalized.chartmetric_id) {
          log('artist_fail', { artist_id: artistId, message: 'No stable id after enrich' });
          stats.failed++;
          stats.errors.push({ artist_id: artistId, message: 'No stable id' });
          return;
        }

        stats.enriched++;
        if (dryRun) artists.push(normalized);
        if (!dryRun) {
          await upsertArtist(normalized);
          stats.upserted++;
          await crmPush.pushArtist(normalized);
        }
        log('artist_success', { artist_id: artistId, upserted: !dryRun });
      } catch (err) {
        stats.failed++;
        stats.errors.push({ artist_id: artistId, message: err.message });
        log('artist_fail', { artist_id: artistId, message: err.message });
      }
    })
  );

  await Promise.all(artistTasks);

  const durationMs = Date.now() - startTime;
  log('job_end', { job_id: jobId, duration_ms: durationMs, ...stats });

  lastRunStatus = {
    last_run_id: jobId,
    last_run_at: new Date().toISOString(),
    fetched: stats.fetched,
    enriched: stats.enriched,
    upserted: stats.upserted,
    failed: stats.failed,
    last_error: stats.errors.length ? stats.errors[stats.errors.length - 1]?.message : null,
  };

  if (config.webhookUrl && config.webhookUrl.trim()) {
    try {
      const axios = require('axios');
      await axios.post(
        config.webhookUrl,
        {
          status: stats.failed > 0 ? 'completed_with_errors' : 'completed',
          job_id: jobId,
          fetched: stats.fetched,
          enriched: stats.enriched,
          upserted: stats.upserted,
          failed: stats.failed,
          errors: stats.errors.slice(0, 50),
          duration_seconds: Math.round(durationMs / 1000),
          dry_run: dryRun,
        },
        { headers: { 'Content-Type': 'application/json' }, timeout: 10000 }
      );
    } catch (e) {
      log('webhook_error', { job_id: jobId, message: e.message });
    }
  }

  return dryRun ? { ...stats, artists } : stats;
}

/**
 * Enrich a single artist by Spotify ID. Used by /api/enrich-artist and for testing all 4 APIs.
 * @param {string} spotifyId - Spotify artist ID
 * @param {{ dryRun?: boolean }} opts - if true, do not upsert to DB
 * @returns {Promise<{ artist: object, sources: object, errors: Array<{ source?: string, message: string }>, upserted: boolean }>}
 */
async function enrichArtistBySpotifyId(spotifyId, opts = {}) {
  const dryRun = opts.dryRun !== false;
  const errors = [];
  const sources = { chartmetric: false, spotify: false, soundcharts: false, socialScraper: false };

  let cmResult = null;
  let spotifyResult = null;
  let soundchartsResult = null;
  let socialScraperResult = null;

  try {
    cmResult = await chartmetric.enrich({ spotify_id: spotifyId });
    if (cmResult) sources.chartmetric = true;
  } catch (e) {
    errors.push({ source: 'chartmetric', message: e.message });
  }

  let latestReleases = null;
  try {
    spotifyResult = await spotify.getArtist(spotifyId);
    if (spotifyResult) sources.spotify = true;
  } catch (e) {
    errors.push({ source: 'spotify', message: e.message });
  }
  try {
    latestReleases = await spotify.getArtistLatestAlbumAndSingle(spotifyId);
  } catch (_) {}

  try {
    soundchartsResult = await soundcharts.getArtistBySpotifyId(spotifyId);
    if (soundchartsResult) sources.soundcharts = true;
  } catch (e) {
    errors.push({ source: 'soundcharts', message: e.message });
  }

  const socialUrls = cmResult?.social_urls || {};
  const instagramUrl = socialUrls.instagram || socialUrls.Instagram;
  if (instagramUrl) {
    try {
      socialScraperResult = await socialScraper.scrapeProfile(instagramUrl);
      if (socialScraperResult) sources.socialScraper = true;
      if (socialScraperResult?.website && !socialScraperResult.email) {
        const linkEmails = await socialScraper.fetchEmailsFromLinkInBio(socialScraperResult.website).catch(() => []);
        if (linkEmails.length > 0) socialScraperResult.email = linkEmails[0];
      }
    } catch (e) {
      errors.push({ source: 'socialScraper', message: e.message });
    }
  }
  if (!socialScraperResult?.email) {
    try {
      const fallbackEmail = await socialScraper.fetchEmailFromCandidateUrls({
        webUrl: cmResult?.web_url ?? null,
        socialUrls: cmResult?.social_urls || {},
      });
      if (fallbackEmail) {
        if (!socialScraperResult) socialScraperResult = {};
        socialScraperResult.email = fallbackEmail;
      }
    } catch (_) {}
  }

  const chartmetricId = cmResult?.chartmetric_id ?? null;
  const normalized = normalize({
    chartmetric: cmResult,
    soundcharts: soundchartsResult,
    spotify: spotifyResult,
    socialScraper: socialScraperResult,
    latestAlbum: latestReleases?.latestAlbum ?? null,
    latestSingle: latestReleases?.latestSingle ?? null,
    spotify_id: spotifyId,
    chartmetric_id: chartmetricId,
  });

  let upserted = false;
  const destCount = (config.crmDestinations || []).filter((d) => d.enabled !== false).length;
  let crmPushResult = destCount > 0 ? { pushed: 0, failed: 0, errors: [], verified: null } : null;

  if (!dryRun && (normalized.spotify_id || normalized.chartmetric_id)) {
    try {
      await upsertArtist(normalized);
      upserted = true;
    } catch (e) {
      errors.push({ source: 'db', message: e.message });
    }
    // Always push to CRM when not dry run (even if local upsert failed) so Supabase gets the artist
    if (destCount > 0) {
      try {
        crmPushResult = await crmPush.pushArtist(normalized);
        if (crmPushResult.errors.length) {
          crmPushResult.errors.forEach((e) => {
            errors.push({ source: 'crm', message: [e.message, e.detail].filter(Boolean).join(' — ') });
          });
        }
      } catch (e) {
        errors.push({ source: 'crm', message: e.message });
        crmPushResult = { pushed: 0, failed: destCount, errors: [{ url: '', message: e.message, detail: e.message }], verified: false };
      }
    }
  }

  return {
    artist: normalized,
    sources,
    errors,
    upserted,
    crm_push: crmPushResult,
  };
}

function getLastRunStatus() {
  return lastRunStatus;
}

module.exports = { run, enrichArtistBySpotifyId, getLastRunStatus };
