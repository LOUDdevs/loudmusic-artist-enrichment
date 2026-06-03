'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { run } = require('../src/jobs/dailyJob');

function parseArgs() {
  const opts = { dryRun: process.argv.includes('--dry-run') };
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--limit=')) opts.limit = parseInt(arg.slice(8), 10);
    else if (arg.startsWith('--country=')) opts.country = arg.slice(10).trim();
    else if (arg.startsWith('--recent-release-within=')) opts.recentReleaseWithin = parseInt(arg.slice(23), 10);
    else if (arg.startsWith('--latest-release-within=')) opts.latestReleaseWithin = parseInt(arg.slice(24), 10);
    else if (arg.startsWith('--max-spotify-followers=')) opts.maxSpotifyFollowers = parseInt(arg.slice(24), 10);
    else if (arg.startsWith('--sort-by=')) opts.sortBy = arg.slice(10).trim();
    else if (arg === '--sort-order-desc') opts.sortOrderDesc = true;
    else if (arg === '--sort-order-asc') opts.sortOrderDesc = false;
    else if (arg.startsWith('--offset=')) opts.offset = parseInt(arg.slice(9), 10);
    else if (arg.startsWith('--tag-ids=')) opts.tagIds = parseInt(arg.slice(10), 10);
    else if (arg === '--use-list-filter') opts.useListFilter = true;
    else if (arg.startsWith('--filter-min=')) opts.filterMin = parseInt(arg.slice(13), 10);
    else if (arg.startsWith('--filter-max=')) opts.filterMax = parseInt(arg.slice(13), 10);
  }
  return opts;
}

const opts = parseArgs();

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`
Run daily job from CLI. Uses saved dashboard defaults for any option not set.

Usage:
  node scripts/run-daily-cli.js [options]

Options:
  --dry-run                    No DB write, no CRM push (returns artist list when done)
  --limit=N                    Max artists to fetch (e.g. 50)
  --country=CODE               Country code2 (e.g. US)
  --recent-release-within=N    Recent release within N days (optional)
  --latest-release-within=N    Latest release within N days (e.g. 30)
  --max-spotify-followers=N    Max Spotify followers (e.g. 20000)
  --sort-by=KEY                spotify_monthly_listeners | spotify_followers | instagram_followers | ...
  --sort-order-desc            Sort descending (default)
  --sort-order-asc             Sort ascending
  --offset=N                   Skip first N artists (optional)
  --tag-ids=N                  Chartmetric parent tag ID (optional)
  --use-list-filter            Use list/filter API (min/max for sort metric)
  --filter-min=N               Min value for sort metric (with --use-list-filter)
  --filter-max=N               Max value for sort metric (with --use-list-filter)

Example (your settings):
  node scripts/run-daily-cli.js --dry-run --limit=50 --country=US --latest-release-within=30 --max-spotify-followers=20000 --sort-by=spotify_monthly_listeners --sort-order-desc

Speed: Set CONCURRENCY=10 (default 5) and optionally SOCIAL_SCRAPER_INTERVAL_MS=1000, LINK_IN_BIO_INTERVAL_MS=1000 to run faster (may hit rate limits).
`);
  process.exit(0);
}

const start = Date.now();
run(opts)
  .then((stats) => {
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    console.log(JSON.stringify({ event: 'run_daily_complete', elapsed_seconds: elapsed, ...stats }));
    process.exit(stats.failed > 0 ? 1 : 0);
  })
  .catch((err) => {
    console.error(JSON.stringify({ event: 'run_daily_error', message: err.message }));
    process.exit(1);
  });
