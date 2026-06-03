'use strict';

/**
 * Create or ensure the Supabase table exists using direct DB connection.
 * Run: SUPABASE_DB_URL=postgresql://... SUPABASE_TABLE=artist node scripts/supabase-migrate.js
 * Table columns match buildSupabasePayload: spotify_id, chartmetric_id, name, image_url, genres,
 * popularity, followers, social_urls, career_stage, country, bio, web_url, full_data, contact_data, timestamps.
 */

require('dotenv').config();
const { Client } = require('pg');

const tableName = (process.env.SUPABASE_TABLE || 'artist').trim().toLowerCase();
if (!/^[a-z0-9_]+$/.test(tableName)) {
  console.error('Invalid SUPABASE_TABLE (use only letters, numbers, underscore)');
  process.exit(1);
}

const SQL_CREATE = `
CREATE TABLE IF NOT EXISTS ${tableName} (
  id              BIGSERIAL PRIMARY KEY,
  spotify_id      VARCHAR(64) UNIQUE,
  chartmetric_id  VARCHAR(64) UNIQUE,
  name            VARCHAR(512),
  image_url       TEXT,
  genres          JSONB DEFAULT '[]',
  popularity      INTEGER,
  followers       BIGINT,
  social_urls     JSONB DEFAULT '{}',
  career_stage    VARCHAR(128),
  country         VARCHAR(8),
  bio             TEXT,
  web_url         TEXT,
  full_data       JSONB DEFAULT '{}',
  contact_data    JSONB DEFAULT '{}',
  enhanced_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_${tableName}_enhanced_at ON ${tableName} (enhanced_at);
`;

const SQL_CONSTRAINTS = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON c.conrelid = t.oid WHERE t.relname = '${tableName}' AND c.conname = '${tableName}_spotify_id_key') THEN
    ALTER TABLE ${tableName} ADD CONSTRAINT ${tableName}_spotify_id_key UNIQUE (spotify_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON c.conrelid = t.oid WHERE t.relname = '${tableName}' AND c.conname = '${tableName}_chartmetric_id_key') THEN
    ALTER TABLE ${tableName} ADD CONSTRAINT ${tableName}_chartmetric_id_key UNIQUE (chartmetric_id);
  END IF;
END $$;
`;

async function run() {
  const url = process.env.SUPABASE_DB_URL?.trim();
  if (!url) {
    console.error('Set SUPABASE_DB_URL in .env');
    process.exit(1);
  }

  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query(SQL_CREATE);
    await client.query(SQL_CONSTRAINTS);
    console.log(`Supabase table "${tableName}" is ready.`);
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

run();
