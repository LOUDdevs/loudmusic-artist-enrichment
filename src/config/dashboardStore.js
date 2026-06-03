'use strict';

const fs = require('fs');
const path = require('path');

const configDir = process.env.DASHBOARD_CONFIG_DIR || path.join(process.cwd(), 'config');
const dailyJobDefaultsPath = path.join(configDir, 'daily-job-defaults.json');
const reachinboxSyncPath = path.join(configDir, 'reachinbox-sync.json');

const ANR_SORT_BY_ALLOWED = [
  'spotify_popularity',
  'spotify_followers',
  'spotify_monthly_listeners',
  'twitter_followers',
  'instagram_followers',
  'wiki_views',
  'soundcloud_followers',
  'tiktok_followers',
  'youtube_channel_views',
];
function isValidSortBy(s) {
  return typeof s === 'string' && s.trim() && ANR_SORT_BY_ALLOWED.includes(s.trim());
}

function ensureConfigDir() {
  try {
    fs.mkdirSync(path.dirname(dailyJobDefaultsPath), { recursive: true });
  } catch (err) {
    // ignore if already exists
  }
}

function getConfig() {
  return require('../config').config;
}

/**
 * Get effective daily job defaults: saved file overrides env.
 * @returns {{ limit: number, country: string, recentReleaseWithin: number|null, latestReleaseWithin: number|null, maxSpotifyFollowers: number|null, sortBy: string, sortOrderDesc: boolean, offset: number, tagIds: number|null, useListFilter: boolean, filterMin: number|null, filterMax: number|null }}
 */
function getDailyJobDefaults() {
  const c = getConfig();
  let saved = {};
  try {
    const raw = fs.readFileSync(dailyJobDefaultsPath, 'utf8');
    saved = JSON.parse(raw);
  } catch (err) {
    // file missing or invalid
  }
  return {
    limit: saved.limit != null && Number.isFinite(saved.limit) ? Math.max(1, Math.min(500, Number(saved.limit))) : c.chartmetricAnrLimit,
    country: typeof saved.country === 'string' && saved.country.trim() ? saved.country.trim() : c.chartmetricAnrCountry,
    recentReleaseWithin: saved.recentReleaseWithin != null && Number.isFinite(saved.recentReleaseWithin) && saved.recentReleaseWithin >= 0
      ? Number(saved.recentReleaseWithin)
      : (c.chartmetricAnrRecentReleaseWithin ?? null),
    latestReleaseWithin: saved.latestReleaseWithin != null && Number.isFinite(saved.latestReleaseWithin) && saved.latestReleaseWithin >= 0
      ? Number(saved.latestReleaseWithin)
      : (c.chartmetricAnrLatestReleaseWithin ?? null),
    maxSpotifyFollowers: saved.maxSpotifyFollowers != null && Number.isFinite(saved.maxSpotifyFollowers) && saved.maxSpotifyFollowers >= 0
      ? Number(saved.maxSpotifyFollowers)
      : (c.chartmetricAnrMaxSpotifyFollowers ?? null),
    sortBy: isValidSortBy(saved.sortBy) ? String(saved.sortBy).trim() : (c.chartmetricAnrSortBy || 'spotify_monthly_listeners'),
    sortOrderDesc: typeof saved.sortOrderDesc === 'boolean' ? saved.sortOrderDesc : c.chartmetricAnrSortOrderDesc !== false,
    offset: saved.offset != null && Number.isFinite(saved.offset) && saved.offset >= 0 ? Math.max(0, Number(saved.offset)) : (c.chartmetricAnrOffset ?? 0),
    tagIds: saved.tagIds != null && Number.isFinite(saved.tagIds) && saved.tagIds >= 0 ? Number(saved.tagIds) : (c.chartmetricAnrTagIds ?? null),
    useListFilter: Boolean(saved.useListFilter),
    filterMin: saved.filterMin != null && Number.isFinite(Number(saved.filterMin)) ? Number(saved.filterMin) : null,
    filterMax: saved.filterMax != null && Number.isFinite(Number(saved.filterMax)) ? Number(saved.filterMax) : null,
  };
}

/**
 * @param {{ limit?: number, country?: string, recentReleaseWithin?: number|null, latestReleaseWithin?: number|null, maxSpotifyFollowers?: number|null, sortBy?: string, sortOrderDesc?: boolean, offset?: number, tagIds?: number|null }} data
 * @returns {{ valid: boolean, error?: string }}
 */
function saveDailyJobDefaults(data) {
  if (data == null || typeof data !== 'object') {
    return { valid: false, error: 'Invalid payload' };
  }
  const limit = data.limit != null ? parseInt(data.limit, 10) : undefined;
  if (limit != null && (Number.isNaN(limit) || limit < 1 || limit > 500)) {
    return { valid: false, error: 'limit must be between 1 and 500' };
  }
  const country = data.country != null ? String(data.country).trim() : undefined;
  let recentReleaseWithin = undefined;
  if (data.hasOwnProperty('recentReleaseWithin')) {
    if (data.recentReleaseWithin === null) recentReleaseWithin = null;
    else { recentReleaseWithin = parseInt(data.recentReleaseWithin, 10); if (Number.isNaN(recentReleaseWithin) || recentReleaseWithin < 0) return { valid: false, error: 'recentReleaseWithin must be a non-negative number' }; }
  }
  let latestReleaseWithin = undefined;
  if (data.hasOwnProperty('latestReleaseWithin')) {
    if (data.latestReleaseWithin === null) latestReleaseWithin = null;
    else { latestReleaseWithin = parseInt(data.latestReleaseWithin, 10); if (Number.isNaN(latestReleaseWithin) || latestReleaseWithin < 0) return { valid: false, error: 'latestReleaseWithin must be a non-negative number' }; }
  }
  let maxSpotifyFollowers = undefined;
  if (data.hasOwnProperty('maxSpotifyFollowers')) {
    if (data.maxSpotifyFollowers === null) maxSpotifyFollowers = null;
    else { maxSpotifyFollowers = parseInt(data.maxSpotifyFollowers, 10); if (Number.isNaN(maxSpotifyFollowers) || maxSpotifyFollowers < 0) return { valid: false, error: 'maxSpotifyFollowers must be a non-negative number' }; }
  }
  let sortBy = undefined;
  if (data.hasOwnProperty('sortBy')) {
    const s = data.sortBy != null ? String(data.sortBy).trim() : '';
    if (!s) return { valid: false, error: 'sortBy must be one of: ' + ANR_SORT_BY_ALLOWED.join(', ') };
    if (!isValidSortBy(s)) return { valid: false, error: 'sortBy must be one of: ' + ANR_SORT_BY_ALLOWED.join(', ') };
    sortBy = s;
  }
  let sortOrderDesc = undefined;
  if (data.hasOwnProperty('sortOrderDesc')) {
    sortOrderDesc = data.sortOrderDesc === true || data.sortOrderDesc === 'true';
  }
  let offset = undefined;
  if (data.hasOwnProperty('offset')) {
    offset = parseInt(data.offset, 10);
    if (Number.isNaN(offset) || offset < 0) return { valid: false, error: 'offset must be a non-negative number' };
  }
  let tagIds = undefined;
  if (data.hasOwnProperty('tagIds')) {
    if (data.tagIds === null || data.tagIds === '') tagIds = null;
    else { tagIds = parseInt(data.tagIds, 10); if (Number.isNaN(tagIds) || tagIds < 0) return { valid: false, error: 'tagIds must be a non-negative integer or null' }; }
  }
  let useListFilter = undefined;
  if (data.hasOwnProperty('useListFilter')) useListFilter = Boolean(data.useListFilter);
  let filterMin = undefined;
  if (data.hasOwnProperty('filterMin')) {
    if (data.filterMin === null || data.filterMin === '') filterMin = null;
    else { const n = parseInt(data.filterMin, 10); if (Number.isNaN(n) || n < 0) return { valid: false, error: 'filterMin must be a non-negative number or null' }; filterMin = n; }
  }
  let filterMax = undefined;
  if (data.hasOwnProperty('filterMax')) {
    if (data.filterMax === null || data.filterMax === '') filterMax = null;
    else { const n = parseInt(data.filterMax, 10); if (Number.isNaN(n) || n < 0) return { valid: false, error: 'filterMax must be a non-negative number or null' }; filterMax = n; }
  }

  const current = getDailyJobDefaults();
  const toWrite = {
    limit: limit !== undefined ? limit : current.limit,
    country: country !== undefined ? country : current.country,
    recentReleaseWithin: data.hasOwnProperty('recentReleaseWithin') ? (recentReleaseWithin !== undefined ? recentReleaseWithin : null) : current.recentReleaseWithin,
    latestReleaseWithin: data.hasOwnProperty('latestReleaseWithin') ? (latestReleaseWithin !== undefined ? latestReleaseWithin : null) : current.latestReleaseWithin,
    maxSpotifyFollowers: data.hasOwnProperty('maxSpotifyFollowers') ? (maxSpotifyFollowers !== undefined ? maxSpotifyFollowers : null) : current.maxSpotifyFollowers,
    sortBy: sortBy !== undefined ? sortBy : current.sortBy,
    sortOrderDesc: sortOrderDesc !== undefined ? sortOrderDesc : current.sortOrderDesc,
    offset: offset !== undefined ? offset : current.offset,
    tagIds: data.hasOwnProperty('tagIds') ? (tagIds !== undefined ? tagIds : null) : current.tagIds,
    useListFilter: useListFilter !== undefined ? useListFilter : current.useListFilter,
    filterMin: data.hasOwnProperty('filterMin') ? (filterMin !== undefined ? filterMin : null) : current.filterMin,
    filterMax: data.hasOwnProperty('filterMax') ? (filterMax !== undefined ? filterMax : null) : current.filterMax,
  };
  ensureConfigDir();
  fs.writeFileSync(dailyJobDefaultsPath, JSON.stringify(toWrite, null, 2), 'utf8');
  return { valid: true };
}

/**
 * @returns {{ campaignId: number|null, criteria: { maxFollowers?: number, careerStages?: string[], country?: string, requireEmail?: boolean } }}
 */
function getReachinboxSyncConfig() {
  try {
    const raw = fs.readFileSync(reachinboxSyncPath, 'utf8');
    const parsed = JSON.parse(raw);
    const campaignId = parsed.campaignId != null && Number.isFinite(Number(parsed.campaignId)) ? Number(parsed.campaignId) : null;
    const criteria = parsed.criteria && typeof parsed.criteria === 'object' ? parsed.criteria : {};
    return {
      campaignId,
      criteria: {
        maxFollowers: criteria.maxFollowers != null && Number.isFinite(Number(criteria.maxFollowers)) ? Number(criteria.maxFollowers) : undefined,
        careerStages: Array.isArray(criteria.careerStages) ? criteria.careerStages.filter((s) => typeof s === 'string') : undefined,
        country: typeof criteria.country === 'string' && criteria.country.trim() ? criteria.country.trim() : undefined,
        requireEmail: Boolean(criteria.requireEmail),
      },
    };
  } catch (err) {
    return { campaignId: null, criteria: {} };
  }
}

/**
 * @param {{ campaignId?: number|null, criteria?: object }} data
 * @returns {{ valid: boolean, error?: string }}
 */
function saveReachinboxSyncConfig(data) {
  if (data == null || typeof data !== 'object') {
    return { valid: false, error: 'Invalid payload' };
  }
  let campaignId = data.campaignId;
  if (campaignId != null) {
    campaignId = Number(campaignId);
    if (!Number.isFinite(campaignId) || campaignId < 0) {
      return { valid: false, error: 'campaignId must be a non-negative number or null' };
    }
  } else {
    campaignId = null;
  }

  let criteria = data.criteria;
  if (criteria == null || typeof criteria !== 'object') {
    criteria = {};
  }
  const normalized = {};
  if (criteria.maxFollowers != null) {
    const n = Number(criteria.maxFollowers);
    if (!Number.isFinite(n) || n < 0) {
      return { valid: false, error: 'criteria.maxFollowers must be a non-negative number' };
    }
    normalized.maxFollowers = n;
  }
  if (criteria.careerStages != null) {
    normalized.careerStages = Array.isArray(criteria.careerStages)
      ? criteria.careerStages.map((s) => String(s).trim()).filter(Boolean)
      : [];
  }
  if (criteria.country != null && String(criteria.country).trim()) {
    normalized.country = String(criteria.country).trim();
  }
  if (criteria.requireEmail != null) {
    normalized.requireEmail = Boolean(criteria.requireEmail);
  }

  const toWrite = { campaignId, criteria: normalized };
  ensureConfigDir();
  fs.writeFileSync(reachinboxSyncPath, JSON.stringify(toWrite, null, 2), 'utf8');
  return { valid: true };
}

module.exports = {
  getDailyJobDefaults,
  saveDailyJobDefaults,
  getReachinboxSyncConfig,
  saveReachinboxSyncConfig,
};
