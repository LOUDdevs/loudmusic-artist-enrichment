'use strict';

require('dotenv').config();

const fs = require('fs');
const path = require('path');

const required = [
  'DATABASE_URL',
  'CRON_SECRET',
  'SOUNDCHARTS_APP_ID',
  'SOUNDCHARTS_API_KEY',
  'SPOTIFY_CLIENT_ID',
  'SPOTIFY_CLIENT_SECRET',
  'SOCIAL_SCRAPER_API_KEY',
];

function loadCrmDestinations() {
  const filePath = process.env.CRM_DESTINATIONS_FILE?.trim();
  if (filePath) {
    try {
      const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
      const raw = fs.readFileSync(resolved, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((d) => d && typeof d.url === 'string' && d.url.trim())
        .map((d) => ({
          url: d.url.trim(),
          method: (d.method === 'PUT' ? 'PUT' : 'POST'),
          headers: { 'Content-Type': 'application/json', ...(d.headers || {}) },
          enabled: d.enabled !== false,
        }));
    } catch (err) {
      console.error('CRM_DESTINATIONS_FILE parse error:', err.message);
      return [];
    }
  }
  const envJson = process.env.CRM_DESTINATIONS?.trim();
  if (!envJson) return [];
  try {
    const parsed = JSON.parse(envJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((d) => d && typeof d.url === 'string' && d.url.trim())
      .map((d) => ({
        url: d.url.trim(),
        method: (d.method === 'PUT' ? 'PUT' : 'POST'),
        headers: { 'Content-Type': 'application/json', ...(d.headers || {}) },
        enabled: d.enabled !== false,
      }));
  } catch (err) {
    console.error('CRM_DESTINATIONS parse error:', err.message);
    return [];
  }
}

function load() {
  const chartmetricKey = process.env.CHARTMETRIC_LIVE_API_KEY?.trim();
  const chartmetricRefresh = process.env.CHARTMETRIC_REFRESH_TOKEN?.trim();
  const hasChartmetric = chartmetricKey || chartmetricRefresh;
  if (!hasChartmetric) {
    console.error(
      'Missing Chartmetric config: set CHARTMETRIC_LIVE_API_KEY or CHARTMETRIC_REFRESH_TOKEN (both are used as refreshtoken in POST /api/token)'
    );
    process.exit(1);
  }

  const missing = required.filter((key) => !process.env[key] || process.env[key].trim() === '');
  if (missing.length > 0) {
    console.error('Missing required environment variables:', missing.join(', '));
    process.exit(1);
  }

  const chartmetricBaseUrl =
    (process.env.CHARTMETRIC_BASE_URL || 'https://api.chartmetric.com').replace(/\/$/, '');
  const socialScraperBaseUrl = (
    process.env.SOCIAL_SCRAPER_BASE_URL || 'https://socialscraper.io/api'
  ).replace(/\/$/, '');

  return {
    databaseUrl: process.env.DATABASE_URL,
    cronSecret: process.env.CRON_SECRET,
    chartmetric: {
      baseUrl: chartmetricBaseUrl,
      // Refreshtoken for POST /api/token: prefer CHARTMETRIC_REFRESH_TOKEN, fallback to CHARTMETRIC_LIVE_API_KEY
      refreshToken: chartmetricRefresh || chartmetricKey || null,
    },
    soundcharts: {
      appId: process.env.SOUNDCHARTS_APP_ID,
      apiKey: process.env.SOUNDCHARTS_API_KEY,
    },
    spotify: {
      clientId: process.env.SPOTIFY_CLIENT_ID,
      clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    },
    socialScraper: {
      baseUrl: socialScraperBaseUrl,
      apiKey: process.env.SOCIAL_SCRAPER_API_KEY,
    },
    scrapingDog: {
      apiKey: process.env.SCRAPINGDOG_API_KEY?.trim() || null,
      baseUrl: (process.env.SCRAPINGDOG_BASE_URL || 'https://api.scrapingdog.com/scrape').replace(/\/$/, ''),
    },
    concurrency: Math.max(1, parseInt(process.env.CONCURRENCY, 10) || 5),
    dryRun: process.env.DRY_RUN === 'true' || process.env.DRY_RUN === '1',
    webhookUrl: process.env.WEBHOOK_URL || '',
    chartmetricAnrLimit: Math.max(1, parseInt(process.env.CHARTMETRIC_ANR_LIMIT, 10) || 50),
    chartmetricAnrCountry: process.env.CHARTMETRIC_ANR_COUNTRY || 'US',
    chartmetricAnrRecentReleaseWithin: process.env.CHARTMETRIC_ANR_RECENT_RELEASE_WITHIN
      ? parseInt(process.env.CHARTMETRIC_ANR_RECENT_RELEASE_WITHIN, 10)
      : null,
    chartmetricAnrLatestReleaseWithin: process.env.CHARTMETRIC_ANR_LATEST_RELEASE_WITHIN
      ? parseInt(process.env.CHARTMETRIC_ANR_LATEST_RELEASE_WITHIN, 10)
      : null,
    chartmetricAnrMaxSpotifyFollowers: process.env.CHARTMETRIC_ANR_MAX_SPOTIFY_FOLLOWERS
      ? parseInt(process.env.CHARTMETRIC_ANR_MAX_SPOTIFY_FOLLOWERS, 10)
      : null,
    chartmetricAnrSortBy: process.env.CHARTMETRIC_ANR_SORT_BY || 'spotify_monthly_listeners',
    chartmetricAnrSortOrderDesc: process.env.CHARTMETRIC_ANR_SORT_ORDER_DESC !== 'false',
    chartmetricAnrOffset: Math.max(0, parseInt(process.env.CHARTMETRIC_ANR_OFFSET, 10) || 0),
    chartmetricAnrTagIds: (() => {
      const v = process.env.CHARTMETRIC_ANR_TAG_IDS;
      if (!v || !v.trim()) return null;
      const n = parseInt(v.trim(), 10);
      return Number.isFinite(n) && n >= 0 ? n : null;
    })(),
    port: parseInt(process.env.PORT, 10) || 3000,
    crmDestinations: loadCrmDestinationsWithSupabase(),
  };
}

function loadCrmDestinationsWithSupabase() {
  const list = loadCrmDestinations();
  const supabaseUrl = process.env.SUPABASE_URL?.trim()?.replace(/\/$/, '');
  const supabaseKey =
    process.env.SUPABASE_SERVICE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim();
  const supabaseTable = (process.env.SUPABASE_TABLE || 'artist').trim() || 'artist';
  // GCP destination: upsert straight into the Cloud SQL copy of the artist table. Replaces the Supabase REST
  // push, which cannot work once the Supabase project is gone. Enabled by GCP_ARTISTS_DATABASE_URL.
  const gcpUrl = process.env.GCP_ARTISTS_DATABASE_URL?.trim();
  if (gcpUrl) {
    list.push({ url: 'gcp-cloudsql:' + supabaseTable, table: supabaseTable, connectionString: gcpUrl, enabled: true, pg: true });
  }
  if (supabaseUrl && supabaseKey) {
    list.push({
      url: `${supabaseUrl}/rest/v1/${supabaseTable}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      enabled: true,
      supabase: true,
    });
  }
  return list;
}

const config = load();
module.exports = { config };
