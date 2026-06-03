#!/usr/bin/env node
'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const PAYLOAD_KEYS = [
  'spotify_id', 'chartmetric_id', 'name', 'image_url', 'genres', 'genres_text',
  'popularity', 'followers', 'social_tiktok', 'social_spotify', 'social_twitter',
  'social_youtube', 'social_facebook', 'social_instagram', 'career_stage',
  'country', 'home_city', 'bio', 'web_url', 'full_data', 'contact_bio', 'contact_instagram_url',
  'contact_instagram_username', 'contact_email', 'contact_website',
  'last_album_name', 'last_album_release_date', 'last_album_spotify_id', 'last_album_url',
  'last_single_name', 'last_single_release_date', 'last_single_spotify_id', 'last_single_url',
  'enhanced_at', 'updated_at',
];

const TABLE_COLUMNS_FROM_SQL = [
  'id', 'spotify_id', 'chartmetric_id', 'name', 'image_url', 'genres', 'genres_text',
  'popularity', 'followers', 'social_tiktok', 'social_spotify', 'social_twitter',
  'social_youtube', 'social_facebook', 'social_instagram', 'career_stage',
  'country', 'home_city', 'bio', 'web_url', 'full_data', 'contact_bio', 'contact_instagram_url',
  'contact_instagram_username', 'contact_email', 'contact_website',
  'last_album_name', 'last_album_release_date', 'last_album_spotify_id', 'last_album_url',
  'last_single_name', 'last_single_release_date', 'last_single_spotify_id', 'last_single_url',
  'enhanced_at', 'created_at', 'updated_at',
];

function main() {
  const insertableTableCols = TABLE_COLUMNS_FROM_SQL.filter((c) => c !== 'id' && c !== 'created_at');
  const payloadSet = new Set(PAYLOAD_KEYS);
  const tableSet = new Set(insertableTableCols);

  let ok = true;
  console.log('=== 1. Payload vs table columns ===');
  const missingInTable = PAYLOAD_KEYS.filter((k) => !tableSet.has(k));
  const extraInPayload = PAYLOAD_KEYS.filter((k) => !insertableTableCols.includes(k));
  if (missingInTable.length) {
    console.log('FAIL: Payload sends columns not in table:', missingInTable.join(', '));
    ok = false;
  } else {
    console.log('OK: Every payload key exists in table (id/created_at are DB-only).');
  }
  const notSent = insertableTableCols.filter((c) => !payloadSet.has(c));
  if (notSent.length) {
    console.log('Info: Table columns we do not send (rely on default):', notSent.join(', '));
  }

  console.log('\n=== 2. Supabase config ===');
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const hasService = !!process.env.SUPABASE_SERVICE_KEY?.trim();
  const hasSecret = !!process.env.SUPABASE_SECRET_KEY?.trim();
  const hasAnon = !!process.env.SUPABASE_ANON_KEY?.trim();
  const keyUsed = hasService ? 'SUPABASE_SERVICE_KEY' : hasSecret ? 'SUPABASE_SECRET_KEY' : hasAnon ? 'SUPABASE_ANON_KEY' : 'NONE';
  if (!supabaseUrl) {
    console.log('FAIL: SUPABASE_URL is not set.');
    ok = false;
  } else {
    console.log('SUPABASE_URL:', supabaseUrl);
  }
  if (keyUsed === 'NONE') {
    console.log('FAIL: No Supabase key set (SUPABASE_SERVICE_KEY, SUPABASE_SECRET_KEY, or SUPABASE_ANON_KEY).');
    ok = false;
  } else {
    console.log('Key in use:', keyUsed);
  }
  console.log('SUPABASE_TABLE:', (process.env.SUPABASE_TABLE || 'artist').trim() || 'artist');

  console.log('\n=== 3. CRM destination (loaded) ===');
  try {
    const { config } = require('../src/config');
    const dests = (config.crmDestinations || []).filter((d) => d.enabled !== false);
    const supabaseDest = dests.find((d) => d.supabase);
    if (!supabaseDest) {
      console.log('FAIL: No Supabase destination in config (URL or key missing).');
      ok = false;
    } else {
      console.log('OK: Supabase destination present:', supabaseDest.url);
    }
  } catch (e) {
    console.log('FAIL: Could not load config:', e.message);
    ok = false;
  }

  console.log('\n' + (ok ? 'All checks passed.' : 'Some checks failed.'));
  process.exit(ok ? 0 : 1);
}

main();
