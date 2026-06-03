'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { config } = require('./config');
const { pool } = require('./db/client');
const { runMigrations } = require('./db/queries');
const { run, enrichArtistBySpotifyId, getLastRunStatus } = require('./jobs/dailyJob');
const { log } = require('./logger');
const dashboardStore = require('./config/dashboardStore');

function parseSpotifyArtistId(input) {
  if (!input || typeof input !== 'string') return null;
  const s = input.trim();
  const m = s.match(/(?:open\.spotify\.com\/artist\/|spotify:artist:)([a-zA-Z0-9]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9]{22}$/.test(s)) return s;
  return null;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json());

app.get('/', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res
      .status(401)
      .set('Content-Type', 'text/html; charset=utf-8')
      .send(
        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Unauthorized</title></head><body>' +
          '<h1>401 Unauthorized</h1>' +
          '<p>Use the dashboard with your secret token in the URL:</p>' +
          '<p><code>/?token=YOUR_CRON_SECRET</code></p>' +
          '<p>Set <code>CRON_SECRET</code> in your .env to match.</p></body></html>'
      );
  }
  const filePath = path.join(__dirname, 'views', 'dashboard.html');
  try {
    const html = fs.readFileSync(filePath, 'utf8');
    res.type('html').send(html);
  } catch (err) {
    log('dashboard_error', { message: err.message });
    res.status(500).send('Dashboard not found');
  }
});

app.get('/api/crm-destinations', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const destinations = (config.crmDestinations || []).map((d) => ({
    url: d.url,
    method: d.method || 'POST',
    enabled: d.enabled !== false,
  }));
  res.json({ destinations });
});

app.get('/internal/status', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const status = getLastRunStatus();
  res.json(status || {});
});

app.get('/api/daily-job-defaults', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const defaults = dashboardStore.getDailyJobDefaults();
  res.json({
    limit: defaults.limit,
    country: defaults.country,
    recentReleaseWithin: defaults.recentReleaseWithin ?? null,
    latestReleaseWithin: defaults.latestReleaseWithin ?? null,
    maxSpotifyFollowers: defaults.maxSpotifyFollowers ?? null,
    sortBy: defaults.sortBy ?? null,
    sortOrderDesc: defaults.sortOrderDesc ?? true,
    offset: defaults.offset ?? 0,
    tagIds: defaults.tagIds ?? null,
    useListFilter: defaults.useListFilter ?? false,
    filterMin: defaults.filterMin ?? null,
    filterMax: defaults.filterMax ?? null,
  });
});

app.put('/api/daily-job-defaults', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const result = dashboardStore.saveDailyJobDefaults(req.body);
  if (!result.valid) {
    return res.status(400).json({ error: result.error });
  }
  const defaults = dashboardStore.getDailyJobDefaults();
  res.json({
    limit: defaults.limit,
    country: defaults.country,
    recentReleaseWithin: defaults.recentReleaseWithin ?? null,
    latestReleaseWithin: defaults.latestReleaseWithin ?? null,
    maxSpotifyFollowers: defaults.maxSpotifyFollowers ?? null,
    sortBy: defaults.sortBy ?? null,
    sortOrderDesc: defaults.sortOrderDesc ?? true,
    offset: defaults.offset ?? 0,
    tagIds: defaults.tagIds ?? null,
    useListFilter: defaults.useListFilter ?? false,
    filterMin: defaults.filterMin ?? null,
    filterMax: defaults.filterMax ?? null,
  });
});

app.get('/api/reachinbox-sync-config', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(dashboardStore.getReachinboxSyncConfig());
});

app.put('/api/reachinbox-sync-config', (req, res) => {
  if (req.query.token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const result = dashboardStore.saveReachinboxSyncConfig(req.body);
  if (!result.valid) {
    return res.status(400).json({ error: result.error });
  }
  res.json(dashboardStore.getReachinboxSyncConfig());
});

app.get('/health', async (req, res) => {
  let db = 'unknown';
  try {
    await pool.query('SELECT 1');
    db = 'ok';
  } catch (e) {
    db = 'error';
    log('health_check', { db: 'error', message: e.message });
  }
  res.status(200).json({ status: 'ok', db });
});

app.post('/internal/run-daily', async (req, res) => {
  const token = req.query.token;
  if (token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const dryRun = req.query.dry_run === 'true' || req.query.dry_run === '1';
  const opts = { dryRun };
  const limit = parseInt(req.query.limit, 10);
  if (!Number.isNaN(limit)) opts.limit = limit;
  const country = (req.query.country || '').trim();
  if (country) opts.country = country;
  const recentReleaseWithin = parseInt(req.query.recent_release_within, 10);
  if (!Number.isNaN(recentReleaseWithin)) opts.recentReleaseWithin = recentReleaseWithin;
  const latestReleaseWithin = parseInt(req.query.latest_release_within, 10);
  if (!Number.isNaN(latestReleaseWithin)) opts.latestReleaseWithin = latestReleaseWithin;
  const maxSpotifyFollowers = parseInt(req.query.max_spotify_followers, 10);
  if (!Number.isNaN(maxSpotifyFollowers)) opts.maxSpotifyFollowers = maxSpotifyFollowers;
  const sortBy = (req.query.sort_by || '').trim();
  if (sortBy) opts.sortBy = sortBy;
  if (req.query.hasOwnProperty('sort_order_desc')) {
    opts.sortOrderDesc = req.query.sort_order_desc === 'true' || req.query.sort_order_desc === '1';
  }
  const offset = parseInt(req.query.offset, 10);
  if (!Number.isNaN(offset) && offset >= 0) opts.offset = offset;
  const tagIds = parseInt(req.query.tag_ids, 10);
  if (!Number.isNaN(tagIds) && tagIds >= 0) opts.tagIds = tagIds;
  if (req.query.use_list_filter === 'true' || req.query.use_list_filter === '1') opts.useListFilter = true;
  const filterMin = parseInt(req.query.filter_min, 10);
  if (!Number.isNaN(filterMin) && filterMin >= 0) opts.filterMin = filterMin;
  const filterMax = parseInt(req.query.filter_max, 10);
  if (!Number.isNaN(filterMax) && filterMax >= 0) opts.filterMax = filterMax;

  if (dryRun) {
    try {
      const stats = await run(opts);
      log('job_completed', stats);
      return res.status(200).json({
        status: 'completed',
        dryRun: true,
        message: 'Dry run finished',
        fetched: stats.fetched,
        enriched: stats.enriched,
        upserted: stats.upserted,
        failed: stats.failed,
        errors: stats.errors,
        artists: stats.artists || [],
      });
    } catch (err) {
      log('job_failed', { message: err.message, stack: err.stack });
      return res.status(500).json({
        status: 'error',
        dryRun: true,
        message: err.message,
      });
    }
  }

  res.status(202).json({ status: 'started', message: 'Daily job started' });
  run(opts)
    .then((stats) => {
      log('job_completed', stats);
    })
    .catch((err) => {
      log('job_failed', { message: err.message, stack: err.stack });
    });
});

app.post('/api/enrich-artist', async (req, res) => {
  const token = req.query.token;
  if (token !== config.cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const spotifyUrl = req.body?.spotify_url ?? req.query.spotify_url;
  const spotifyIdInput = req.body?.spotify_id ?? req.query.spotify_id ?? spotifyUrl;
  const spotifyId = parseSpotifyArtistId(spotifyIdInput);
  if (!spotifyId) {
    return res.status(400).json({
      error: 'Invalid or missing Spotify artist ID',
      hint: 'Provide spotify_url (e.g. https://open.spotify.com/artist/...) or spotify_id (22-char ID) in body or query',
    });
  }
  const upsert = req.query.upsert === 'true' || req.query.upsert === '1';
  try {
    const result = await enrichArtistBySpotifyId(spotifyId, { dryRun: !upsert });
    const destCount = (config.crmDestinations || []).filter((d) => d.enabled !== false).length;
    result.crm_destinations_count = destCount;
    if (result.crm_push == null && destCount > 0) {
      result.crm_push = { pushed: 0, failed: 0, errors: [], verified: null };
    }
    // Ensure crm_push is always present when we have destinations (defensive for older clients)
    if (destCount > 0 && (result.crm_push == null || typeof result.crm_push !== 'object')) {
      result.crm_push = { pushed: 0, failed: 0, errors: [], verified: null };
    }
    return res.status(200).json(result);
  } catch (err) {
    log('enrich_artist_error', { spotify_id: spotifyId, message: err.message });
    return res.status(500).json({
      error: err.message,
      artist: null,
      sources: {},
      errors: [{ source: 'server', message: err.message }],
      upserted: false,
    });
  }
});

async function start() {
  try {
    await runMigrations();
  } catch (err) {
    log('migration_failed', { message: err.message });
    process.exit(1);
  }
  app.listen(config.port, () => {
    log('server_started', { port: config.port });
    const supabaseDest = (config.crmDestinations || []).find((d) => d.supabase);
    if (supabaseDest) {
      log('crm_supabase_configured', { url: supabaseDest.url });
    } else {
      const hasUrl = !!process.env.SUPABASE_URL;
      log('crm_supabase_missing', { hint: hasUrl ? 'Set SUPABASE_SECRET_KEY or SUPABASE_ANON_KEY' : 'Set SUPABASE_URL and SUPABASE_SECRET_KEY in container env or .env' });
    }
  });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
