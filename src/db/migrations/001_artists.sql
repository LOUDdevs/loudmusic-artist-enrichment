-- Artist Enrichment CRM: single artists table with JSONB for full_data and contact_data

CREATE TABLE IF NOT EXISTS artists (
    id              SERIAL PRIMARY KEY,
    spotify_id      VARCHAR(64),
    chartmetric_id  VARCHAR(64),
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

-- Unique constraints for upsert (partial indexes for nullable columns)
CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_spotify_id
    ON artists (spotify_id) WHERE spotify_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_chartmetric_id
    ON artists (chartmetric_id) WHERE chartmetric_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_artists_enhanced_at ON artists (enhanced_at);
