'use strict';

const fs = require('fs');
const path = require('path');
const { pool } = require('./client');

const UPSERT_BY_SPOTIFY = `
INSERT INTO artists (
    spotify_id, chartmetric_id, name, image_url, genres, popularity, followers,
    social_urls, career_stage, country, bio, web_url, full_data, contact_data, enhanced_at, updated_at
) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::jsonb, $14::jsonb, NOW(), NOW())
ON CONFLICT (spotify_id) DO UPDATE SET
    chartmetric_id = COALESCE(EXCLUDED.chartmetric_id, artists.chartmetric_id),
    name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''), artists.name),
    image_url = COALESCE(NULLIF(TRIM(EXCLUDED.image_url), ''), artists.image_url),
    genres = CASE WHEN EXCLUDED.genres IS NOT NULL AND jsonb_array_length(EXCLUDED.genres) > 0 THEN EXCLUDED.genres ELSE artists.genres END,
    popularity = COALESCE(EXCLUDED.popularity, artists.popularity),
    followers = COALESCE(EXCLUDED.followers, artists.followers),
    social_urls = artists.social_urls || EXCLUDED.social_urls,
    career_stage = COALESCE(NULLIF(TRIM(EXCLUDED.career_stage), ''), artists.career_stage),
    country = COALESCE(NULLIF(TRIM(EXCLUDED.country), ''), artists.country),
    bio = COALESCE(NULLIF(TRIM(EXCLUDED.bio), ''), artists.bio),
    web_url = COALESCE(NULLIF(TRIM(EXCLUDED.web_url), ''), artists.web_url),
    full_data = artists.full_data || EXCLUDED.full_data,
    contact_data = artists.contact_data || EXCLUDED.contact_data,
    enhanced_at = NOW(),
    updated_at = NOW();
`;

const UPSERT_BY_CHARTMETRIC = `
INSERT INTO artists (
    spotify_id, chartmetric_id, name, image_url, genres, popularity, followers,
    social_urls, career_stage, country, bio, web_url, full_data, contact_data, enhanced_at, updated_at
) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::jsonb, $14::jsonb, NOW(), NOW())
ON CONFLICT (chartmetric_id) DO UPDATE SET
    spotify_id = COALESCE(EXCLUDED.spotify_id, artists.spotify_id),
    name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''), artists.name),
    image_url = COALESCE(NULLIF(TRIM(EXCLUDED.image_url), ''), artists.image_url),
    genres = CASE WHEN EXCLUDED.genres IS NOT NULL AND jsonb_array_length(EXCLUDED.genres) > 0 THEN EXCLUDED.genres ELSE artists.genres END,
    popularity = COALESCE(EXCLUDED.popularity, artists.popularity),
    followers = COALESCE(EXCLUDED.followers, artists.followers),
    social_urls = artists.social_urls || EXCLUDED.social_urls,
    career_stage = COALESCE(NULLIF(TRIM(EXCLUDED.career_stage), ''), artists.career_stage),
    country = COALESCE(NULLIF(TRIM(EXCLUDED.country), ''), artists.country),
    bio = COALESCE(NULLIF(TRIM(EXCLUDED.bio), ''), artists.bio),
    web_url = COALESCE(NULLIF(TRIM(EXCLUDED.web_url), ''), artists.web_url),
    full_data = artists.full_data || EXCLUDED.full_data,
    contact_data = artists.contact_data || EXCLUDED.contact_data,
    enhanced_at = NOW(),
    updated_at = NOW();
`;

function serializeJson(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') return val;
  return JSON.stringify(val);
}

async function upsertArtist(artist) {
  const spotifyId = artist.spotify_id || null;
  const chartmetricId = artist.chartmetric_id || null;
  const name = artist.name || null;
  const imageUrl = artist.image_url || null;
  const genres = serializeJson(Array.isArray(artist.genres) ? artist.genres : (artist.genres || []));
  const popularity = artist.popularity != null ? artist.popularity : null;
  const followers = artist.followers != null ? artist.followers : null;
  const socialUrls = serializeJson(artist.social_urls || {});
  const careerStage = artist.career_stage || null;
  const country = artist.country || null;
  const bio = artist.bio || null;
  const webUrl = artist.web_url || null;
  const fullData = serializeJson(artist.full_data || {});
  const contactData = serializeJson(artist.contact_data || {});

  const params = [
    spotifyId, chartmetricId, name, imageUrl, genres, popularity, followers,
    socialUrls, careerStage, country, bio, webUrl, fullData, contactData,
  ];

  if (spotifyId) {
    await pool.query(UPSERT_BY_SPOTIFY, params);
  } else if (chartmetricId) {
    await pool.query(UPSERT_BY_CHARTMETRIC, params);
  } else {
    throw new Error('Artist must have at least spotify_id or chartmetric_id for upsert');
  }
}

async function runMigrations() {
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
  }
}

module.exports = { upsertArtist, runMigrations, pool };
