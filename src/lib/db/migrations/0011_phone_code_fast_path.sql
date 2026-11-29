-- SMS one-time codes (possession check), the demo SMS outbox, birth certificate numbers, and high-risk check contexts.
ALTER TYPE verif_context_t ADD VALUE IF NOT EXISTS 'transfusion';
ALTER TYPE verif_context_t ADD VALUE IF NOT EXISTS 'discharge';
ALTER TYPE verif_context_t ADD VALUE IF NOT EXISTS 'bed_move';

ALTER TABLE patients ADD COLUMN IF NOT EXISTS birth_cert_enc bytea;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS birth_cert_bidx bytea;
CREATE INDEX IF NOT EXISTS patients_birth_cert_bidx_idx ON patients(birth_cert_bidx) WHERE birth_cert_bidx IS NOT NULL;

CREATE TABLE IF NOT EXISTS phone_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  sent_by uuid NOT NULL REFERENCES users(id),
  recipient text NOT NULL CHECK (recipient IN ('patient','guardian')),
  phone_bidx bytea NOT NULL,
  code_hash bytea NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  locked_at timestamptz
);
CREATE INDEX IF NOT EXISTS phone_codes_patient_recent ON phone_codes(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS phone_codes_sender_recent ON phone_codes(sent_by, created_at DESC);

-- Demo delivery only (closed network): the message is encrypted at rest and purged after a short time.
CREATE TABLE IF NOT EXISTS sms_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_by uuid NOT NULL REFERENCES users(id),
  to_masked text NOT NULL,
  body_enc bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_outbox_sender_recent ON sms_outbox(sent_by, created_at DESC);
