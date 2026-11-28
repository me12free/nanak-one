-- Ward scoping for nurses. A nurse with ward assignments opens charts on those wards; any other chart needs a
-- break-the-glass reason, which grants that one patient for a short time and is audited.
CREATE TABLE IF NOT EXISTS user_wards (
  user_id uuid NOT NULL REFERENCES users(id),
  ward_id uuid NOT NULL REFERENCES wards(id),
  PRIMARY KEY (user_id, ward_id)
);

CREATE TABLE IF NOT EXISTS break_glass_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  patient_id uuid NOT NULL REFERENCES patients(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS break_glass_lookup_idx ON break_glass_grants(user_id, patient_id, expires_at DESC);
