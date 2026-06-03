-- Add explicit UNIQUE constraints so ON CONFLICT (spotify_id) / ON CONFLICT (chartmetric_id) are satisfied.
-- Partial unique indexes alone can fail to match in some contexts; these constraints guarantee upsert works.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'artists_spotify_id_key' AND conrelid = 'artists'::regclass
  ) THEN
    ALTER TABLE artists ADD CONSTRAINT artists_spotify_id_key UNIQUE (spotify_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'artists_chartmetric_id_key' AND conrelid = 'artists'::regclass
  ) THEN
    ALTER TABLE artists ADD CONSTRAINT artists_chartmetric_id_key UNIQUE (chartmetric_id);
  END IF;
END $$;
