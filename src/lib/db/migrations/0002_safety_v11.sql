ALTER TYPE verif_context_t ADD VALUE IF NOT EXISTS 'queue_call';
ALTER TABLE verification_events DROP CONSTRAINT IF EXISTS verification_events_entry_check;
ALTER TABLE verification_events ADD CONSTRAINT verification_events_entry_check
  CHECK (entry IN ('wristband_scan','ward_board','search','order_list','queue'));

-- Flag, never merge: a decision is recorded for the HMIS records team; no patient row is moved or deleted.
CREATE TABLE duplicate_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_a uuid NOT NULL REFERENCES patients(id),
  patient_b uuid NOT NULL REFERENCES patients(id),
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  band band_t NOT NULL,
  features jsonb NOT NULL,
  conflicts text[] NOT NULL DEFAULT '{}',
  engine_version text NOT NULL,
  status text NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','same_person','different_people','undone')),
  suggested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_reason text,
  undone_by uuid REFERENCES users(id),
  undone_at timestamptz,
  undo_reason text,
  version int NOT NULL DEFAULT 1,
  CHECK (patient_a < patient_b),
  CHECK (status IN ('candidate','undone') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL)),
  CHECK (status <> 'undone' OR (undone_by IS NOT NULL AND undo_reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_duplicate_pair ON duplicate_candidates(patient_a, patient_b) WHERE status IN ('candidate','same_person');
CREATE INDEX duplicate_candidates_queue_idx ON duplicate_candidates(status, band, suggested_at);

CREATE TABLE patient_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  other_patient_id uuid NOT NULL REFERENCES patients(id),
  link_type text NOT NULL CHECK (link_type IN ('seealso')),
  duplicate_id uuid NOT NULL REFERENCES duplicate_candidates(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  CHECK (patient_id <> other_patient_id)
);
CREATE UNIQUE INDEX one_active_patient_link ON patient_links(patient_id, other_patient_id) WHERE retired_at IS NULL;

CREATE TABLE consistency_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  code text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('low','medium','high')),
  message text NOT NULL,
  evidence jsonb NOT NULL,
  evidence_hash bytea NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved','false_alarm')),
  engine_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid REFERENCES users(id),
  acknowledged_at timestamptz,
  resolved_by uuid REFERENCES users(id),
  resolved_at timestamptz,
  resolution_reason text,
  version int NOT NULL DEFAULT 1,
  CHECK (status NOT IN ('resolved','false_alarm') OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_flag ON consistency_flags(patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged');
CREATE INDEX consistency_flags_status_idx ON consistency_flags(status, created_at DESC);
CREATE INDEX consistency_flags_patient_idx ON consistency_flags(patient_id);

CREATE TABLE queue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_point text NOT NULL CHECK (service_point ~ '^[A-Z0-9-]{2,20}$'),
  service_day date NOT NULL DEFAULT current_date,
  ticket_no int NOT NULL,
  patient_id uuid NOT NULL REFERENCES patients(id),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','called','served','no_show')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  called_by uuid REFERENCES users(id),
  called_at timestamptz,
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  UNIQUE (service_point, service_day, ticket_no)
);
CREATE INDEX queue_tickets_open_idx ON queue_tickets(service_point, status, ticket_no);

CREATE TABLE case_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('duplicate','consistency_flag')),
  subject_id uuid NOT NULL,
  output jsonb NOT NULL,
  model text NOT NULL,
  input_hash bytea NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_reviews_subject_idx ON case_reviews(subject_type, subject_id, created_at DESC);
