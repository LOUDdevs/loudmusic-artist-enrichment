#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const { enrichArtistBySpotifyId } = require('../src/jobs/dailyJob');
const crmPush = require('../src/services/crmPush');

const SPOTIFY_ID = process.argv[2] || '3WhzS2t2Gg5EHMp4ZB49hU';
const SKIP_LOCAL_DB = process.env.SKIP_LOCAL_DB === '1' || process.env.SKIP_LOCAL_DB === 'true';

async function main() {
  console.log('Enriching artist:', SPOTIFY_ID, SKIP_LOCAL_DB ? '(push to Supabase only, skip local DB)' : '');
  const result = await enrichArtistBySpotifyId(SPOTIFY_ID, { dryRun: SKIP_LOCAL_DB });
  let crmPushResult = result.crm_push;
  if (SKIP_LOCAL_DB && result.artist && (result.artist.spotify_id || result.artist.chartmetric_id)) {
    console.log('Pushing to CRM only...');
    crmPushResult = await crmPush.pushArtist(result.artist);
  }
  console.log(JSON.stringify({
    upserted: result.upserted,
    errors: result.errors,
    crm_push: crmPushResult,
    artist_name: result.artist?.name,
    spotify_id: result.artist?.spotify_id,
    chartmetric_id: result.artist?.chartmetric_id,
  }, null, 2));
  if (crmPushResult?.errors?.length) {
    console.error('\n--- CRM push errors ---');
    crmPushResult.errors.forEach((e) => console.error(JSON.stringify(e, null, 2)));
  }
  process.exit(crmPushResult?.failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
