ALTER TABLE patients ADD COLUMN IF NOT EXISTS preferred_language text CHECK (preferred_language IS NULL OR length(preferred_language) BETWEEN 2 AND 40);
