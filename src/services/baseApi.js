'use strict';

const axios = require('axios');
const { config } = require('../config');
const { createRateLimitedQueue, withRetry } = require('../rateLimit');
const chartmetric = require('./chartmetric');

const queue = createRateLimitedQueue('baseApi', {
  concurrency: 1,
  intervalCap: 2,
  interval: 1000,
});

/** Map our sortBy (ANR) to Chartmetric list/filter sortColumn and min/max param name. */
const LIST_FILTER_SORT_MAP = {
  spotify_popularity: { sortColumn: 'latest.sp_popularity', filterParam: 'sp_p' },
  spotify_followers: { sortColumn: 'latest.sp_followers', filterParam: 'sp_f' },
  spotify_monthly_listeners: { sortColumn: 'latest.sp_monthly_listeners', filterParam: 'sp_ml' },
  twitter_followers: { sortColumn: 'latest.ts_followers', filterParam: 'tw_f' },
  instagram_followers: { sortColumn: 'latest.ins_followers', filterParam: 'ig_f' },
  wiki_views: { sortColumn: 'latest.wp_views', filterParam: 'wp_v' },
  soundcloud_followers: { sortColumn: 'latest.soundcloud_followers', filterParam: 'sc_f' },
  tiktok_followers: { sortColumn: 'latest.tiktok_followers', filterParam: 'tt_f' },
  youtube_channel_views: { sortColumn: 'latest.ycs_views', filterParam: 'ytc_v' },
};

/**
 * Fetch artist list from Chartmetric ANR by social index.
 * If ANR response doesn't include social URLs, fetch artist URLs by chartmetric_id for each.
 * @param {{ limit?: number, country?: string, sortBy?: string, sortOrderDesc?: boolean, offset?: number, tagIds?: number|null, recentReleaseWithin?: number|null, latestReleaseWithin?: number|null, maxSpotifyFollowers?: number|null }} opts
 * @returns {Promise<Array<{ chartmetric_id: string, spotify_id?: string, name?: string, social_urls?: object }>>}
 */
async function getAnrArtists(opts = {}) {
  const limit = opts.limit ?? config.chartmetricAnrLimit;
  const country = opts.country ?? config.chartmetricAnrCountry;

  const fn = async () => {
    const baseUrl = config.chartmetric.baseUrl;
    const token = await chartmetric.getToken();
    const url = `${baseUrl}/api/artist/anr/by/social-index`;
    const params = {
      sortBy: opts.sortBy ?? config.chartmetricAnrSortBy,
      limit,
      code2: country,
    };
    const sortOrderDesc = opts.sortOrderDesc ?? config.chartmetricAnrSortOrderDesc;
    params.sortOrderDesc = sortOrderDesc !== false;
    const offset = opts.offset ?? config.chartmetricAnrOffset;
    if (offset != null && offset >= 0) params.offset = offset;
    const tagIds = opts.tagIds ?? config.chartmetricAnrTagIds;
    if (tagIds != null) params.tagIds = tagIds;
    const recentReleaseWithin = opts.recentReleaseWithin ?? config.chartmetricAnrRecentReleaseWithin;
    if (recentReleaseWithin != null) params.recentReleaseWithin = recentReleaseWithin;
    const latestReleaseWithin = opts.latestReleaseWithin ?? config.chartmetricAnrLatestReleaseWithin;
    if (latestReleaseWithin != null) params.latestReleaseWithin = latestReleaseWithin;
    const maxSpotifyFollowers = opts.maxSpotifyFollowers ?? config.chartmetricAnrMaxSpotifyFollowers;
    if (maxSpotifyFollowers != null) params.maxSpotifyFollowers = maxSpotifyFollowers;

    const res = await axios.get(url, {
      params,
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15000,
    });
    const list = Array.isArray(res.data?.obj) ? res.data.obj : (res.data?.data ?? []) || [];
    const artists = list.map((a) => ({
      chartmetric_id: String(a.cmid ?? a.chartmetric_id ?? a.id ?? ''),
      spotify_id: a.spotify_artist_ids?.[0] ?? a.spotify_id ?? a.spotifyId ?? null,
      name: a.name ?? null,
      social_urls: a.social_urls ?? null,
    })).filter((a) => a.chartmetric_id);

    for (const artist of artists) {
      if (!artist.social_urls) {
        try {
          const urls = await chartmetric.getArtistUrls(artist.chartmetric_id);
          if (urls) artist.social_urls = urls;
        } catch (_) {
          artist.social_urls = {};
        }
      }
    }
    return artists;
  };

  return queue.add(() => withRetry(fn));
}

/**
 * Fetch artist list from Chartmetric list/filter endpoint (supports min/max for sort metric).
 * Returns same shape as getAnrArtists; spotify_id may be null (enrichment fills it).
 * @param {{ limit?: number, country?: string, sortBy?: string, sortOrderDesc?: boolean, offset?: number, tagIds?: number|null, filterMin?: number|null, filterMax?: number|null }} opts
 * @returns {Promise<Array<{ chartmetric_id: string, spotify_id?: string, name?: string, social_urls?: object }>>}
 */
async function getArtistListFilter(opts = {}) {
  const limit = Math.min(100, opts.limit ?? config.chartmetricAnrLimit);
  const country = opts.country ?? config.chartmetricAnrCountry;
  const sortBy = opts.sortBy ?? config.chartmetricAnrSortBy;
  const mapping = LIST_FILTER_SORT_MAP[sortBy] || LIST_FILTER_SORT_MAP.spotify_monthly_listeners;

  const fn = async () => {
    const baseUrl = config.chartmetric.baseUrl;
    const token = await chartmetric.getToken();
    const url = `${baseUrl}/api/artist/list/filter`;
    const params = {
      limit,
      offset: Math.max(0, opts.offset ?? config.chartmetricAnrOffset ?? 0),
      code2: country,
      sortColumn: mapping.sortColumn,
      sortOrderDesc: opts.sortOrderDesc ?? config.chartmetricAnrSortOrderDesc !== false,
    };
    const tagId = opts.tagIds ?? config.chartmetricAnrTagIds;
    if (tagId != null) params.tagId = tagId;
    const minVal = opts.filterMin != null && Number.isFinite(Number(opts.filterMin)) ? Number(opts.filterMin) : null;
    const maxVal = opts.filterMax != null && Number.isFinite(Number(opts.filterMax)) ? Number(opts.filterMax) : null;
    if (minVal != null || maxVal != null) {
      const arr = [minVal != null ? minVal : 0, maxVal != null ? maxVal : 999999999];
      params[mapping.filterParam] = arr;
    }
    const res = await axios.get(url, {
      params,
      paramsSerializer: (p) => {
        const parts = [];
        for (const [k, v] of Object.entries(p)) {
          if (Array.isArray(v)) parts.push(v.map((val) => `${encodeURIComponent(k)}[]=${encodeURIComponent(val)}`).join('&'));
          else if (v != null && v !== '') parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
        }
        return parts.join('&');
      },
      headers: { Authorization: `Bearer ${token}` },
      timeout: 20000,
    });
    const list = Array.isArray(res.data?.obj) ? res.data.obj : [];
    const artists = list.map((a) => ({
      chartmetric_id: String(a.cm_artist ?? a.cmid ?? a.chartmetric_id ?? a.id ?? ''),
      spotify_id: a.spotify_artist_ids?.[0] ?? a.spotify_id ?? null,
      name: a.name ?? null,
      social_urls: null,
    })).filter((a) => a.chartmetric_id);

    for (const artist of artists) {
      if (!artist.social_urls) {
        try {
          const urls = await chartmetric.getArtistUrls(artist.chartmetric_id);
          if (urls) artist.social_urls = urls;
        } catch (_) {
          artist.social_urls = {};
        }
      }
    }
    return artists;
  };

  return queue.add(() => withRetry(fn));
}

module.exports = { getAnrArtists, getArtistListFilter };
