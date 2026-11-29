-- Clinical notes at each stage (triage, consultation, ward round, nursing handover, discharge). Additive only.
CREATE TABLE IF NOT EXISTS clinical_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  admission_id uuid REFERENCES admissions(id),
  encounter_ref text CHECK (encounter_ref IS NULL OR length(encounter_ref) BETWEEN 1 AND 80),
  note_type text NOT NULL CHECK (note_type IN ('triage','consultation','ward_round','handover','discharge')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed','amended','discarded')),
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  identity_cues jsonb NOT NULL DEFAULT '[]'::jsonb,
  transcript text CHECK (transcript IS NULL OR length(transcript) <= 40000),
  consent_given boolean NOT NULL DEFAULT false,
  speaker_note text CHECK (speaker_note IS NULL OR length(speaker_note) <= 300),
  author_id uuid NOT NULL REFERENCES users(id),
  author_role text NOT NULL,
  amends_id uuid REFERENCES clinical_notes(id),
  amend_reason text CHECK (amend_reason IS NULL OR length(amend_reason) BETWEEN 5 AND 500),
  signed_by uuid REFERENCES users(id),
  signed_at timestamptz,
  identity_acknowledged boolean NOT NULL DEFAULT false,
  source_record_id uuid REFERENCES source_records(id),
  flag_id uuid REFERENCES consistency_flags(id),
  ai_model text,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('signed','amended') OR (signed_by IS NOT NULL AND signed_at IS NOT NULL AND source_record_id IS NOT NULL)),
  CHECK (amends_id IS NULL OR amend_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS clinical_notes_patient_idx ON clinical_notes(patient_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS clinical_notes_one_open_amendment ON clinical_notes(amends_id) WHERE amends_id IS NOT NULL AND status = 'draft';
