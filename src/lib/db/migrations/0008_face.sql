-- Face verification: encrypted enrolment templates and single-use check results. Images are never stored.
CREATE TABLE IF NOT EXISTS face_templates (
  patient_id uuid PRIMARY KEY REFERENCES patients(id),
  embedding_enc bytea NOT NULL,
  model text NOT NULL,
  photo_sha256 bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS face_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('live','id_card')),
  outcome text NOT NULL CHECK (outcome IN ('match','no_match','inconclusive','unavailable')),
  advisory boolean NOT NULL DEFAULT false,
  score_bucket text NOT NULL,
  live_embedding_enc bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS face_checks_user_recent ON face_checks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS face_checks_patient_recent ON face_checks(patient_id, created_at DESC);
