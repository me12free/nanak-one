CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE role_t        AS ENUM ('nurse','doctor','records_clerk','lab','admin','auditor');
CREATE TYPE sex_t         AS ENUM ('female','male','other','unknown');
CREATE TYPE dob_prec_t    AS ENUM ('day','month','year','unknown');
CREATE TYPE origin_t      AS ENUM ('registration','ward','lab','pharmacy','radiology','outpatient','order_entry');
CREATE TYPE link_status_t AS ENUM ('candidate','confirmed','rejected','undone');
CREATE TYPE band_t        AS ENUM ('strong','possible');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (username = lower(username)),
  display_name text NOT NULL,
  role role_t NOT NULL,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  must_change_password boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE login_attempts (
  id bigserial PRIMARY KEY,
  username text NOT NULL,
  ip text NOT NULL,
  success boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_user_ip_idx ON login_attempts(username, ip, at DESC);
CREATE INDEX login_attempts_ip_idx ON login_attempts(ip, at DESC);

CREATE TABLE patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mrn text NOT NULL UNIQUE,
  given_name text NOT NULL,
  middle_names text,
  family_name text NOT NULL,
  other_names text[] NOT NULL DEFAULT '{}',
  name_search text NOT NULL,
  name_phonetic text[] NOT NULL,
  dob date,
  dob_precision dob_prec_t NOT NULL,
  sex sex_t NOT NULL,
  phone_enc bytea, phone_bidx bytea,
  national_id_enc bytea, national_id_bidx bytea,
  sha_number_enc bytea, sha_bidx bytea,
  is_temporary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX patients_name_trgm ON patients USING gin (name_search gin_trgm_ops);
CREATE INDEX patients_phon ON patients USING gin (name_phonetic);
CREATE INDEX patients_dob_idx ON patients(dob);
CREATE INDEX patients_phone_bidx_idx ON patients(phone_bidx);
CREATE UNIQUE INDEX patients_national_id_bidx_uq ON patients(national_id_bidx) WHERE national_id_bidx IS NOT NULL;
CREATE UNIQUE INDEX patients_sha_bidx_uq ON patients(sha_bidx) WHERE sha_bidx IS NOT NULL;

CREATE TABLE import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  adapter text NOT NULL,
  received int NOT NULL,
  inserted int NOT NULL,
  duplicates int NOT NULL,
  rejected int NOT NULL,
  started_by uuid REFERENCES users(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE source_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  origin origin_t NOT NULL,
  origin_ref text NOT NULL,
  import_batch_id uuid REFERENCES import_batches(id),
  title text NOT NULL,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  raw_name text NOT NULL,
  raw_dob text,
  parsed_dob date,
  dob_precision dob_prec_t NOT NULL DEFAULT 'unknown',
  raw_sex sex_t NOT NULL DEFAULT 'unknown',
  raw_mrn text,
  phone_enc bytea, phone_bidx bytea,
  national_id_enc bytea, national_id_bidx bytea,
  sha_number_enc bytea, sha_bidx bytea,
  name_search text NOT NULL,
  name_phonetic text[] NOT NULL,
  UNIQUE (origin, origin_ref)
);
CREATE INDEX source_records_name_trgm ON source_records USING gin (name_search gin_trgm_ops);
CREATE INDEX source_records_phon ON source_records USING gin (name_phonetic);

CREATE TABLE record_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL REFERENCES source_records(id),
  patient_id uuid NOT NULL REFERENCES patients(id),
  status link_status_t NOT NULL DEFAULT 'candidate',
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  band band_t NOT NULL,
  features jsonb NOT NULL,
  conflicts text[] NOT NULL DEFAULT '{}',
  engine_version text NOT NULL,
  method text NOT NULL CHECK (method IN ('engine','manual','origin')),
  suggested_by uuid REFERENCES users(id),
  suggested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_reason text,
  undone_by uuid REFERENCES users(id),
  undone_at timestamptz,
  undo_reason text,
  version int NOT NULL DEFAULT 1,
  CHECK (status = 'candidate' OR method = 'origin' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (status = 'candidate' OR decided_at IS NOT NULL),
  CHECK (status <> 'rejected' OR decision_reason IS NOT NULL),
  CHECK (status <> 'undone'  OR (undone_by IS NOT NULL AND undo_reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_confirmed_per_record ON record_links(source_record_id) WHERE status = 'confirmed';
CREATE UNIQUE INDEX one_open_per_pair ON record_links(source_record_id, patient_id) WHERE status IN ('candidate','confirmed');
CREATE INDEX record_links_patient_status_idx ON record_links(patient_id, status);
CREATE INDEX record_links_queue_idx ON record_links(status, band, suggested_at);

CREATE TABLE wards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL
);

CREATE TABLE admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  ward_id uuid NOT NULL REFERENCES wards(id),
  bed_label text NOT NULL,
  admitted_at timestamptz NOT NULL,
  discharged_at timestamptz,
  attending text,
  primary_diagnosis text,
  source_record_id uuid REFERENCES source_records(id)
);
CREATE UNIQUE INDEX one_bed_occupant ON admissions(ward_id, bed_label) WHERE discharged_at IS NULL;
CREATE UNIQUE INDEX one_open_admission ON admissions(patient_id) WHERE discharged_at IS NULL;

CREATE TABLE observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL REFERENCES source_records(id),
  code text NOT NULL,
  raw_name text NOT NULL,
  value_num numeric,
  value_text text,
  unit text,
  ref_low numeric,
  ref_high numeric,
  flag text CHECK (flag IN ('L','H','N','A','POS','NEG')),
  effective_at timestamptz NOT NULL
);
CREATE TABLE conditions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL REFERENCES source_records(id),
  category text NOT NULL CHECK (category IN ('problem','diagnosis','allergy')),
  code text,
  text text NOT NULL,
  clinical_status text NOT NULL DEFAULT 'active',
  onset date
);
CREATE TABLE medications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL REFERENCES source_records(id),
  drug text NOT NULL,
  drug_code text,
  dose text,
  route text,
  frequency text,
  status text NOT NULL DEFAULT 'active',
  start_date date,
  end_date date
);
CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL REFERENCES source_records(id),
  kind text NOT NULL,
  text text NOT NULL
);
CREATE INDEX observations_sr_idx ON observations(source_record_id);
CREATE INDEX conditions_sr_idx ON conditions(source_record_id);
CREATE INDEX medications_sr_idx ON medications(source_record_id);
CREATE INDEX notes_sr_idx ON notes(source_record_id);

CREATE TABLE summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  input_hash bytea NOT NULL,
  model text NOT NULL,
  content jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, input_hash)
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users(id),
  actor_role role_t,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  patient_id uuid,
  details jsonb NOT NULL DEFAULT '{}',
  request_id text,
  prev_hash bytea,
  hash bytea NOT NULL
);
CREATE INDEX audit_patient_idx ON audit_log(patient_id, at DESC);
CREATE INDEX audit_actor_idx ON audit_log(actor_user_id, at DESC);
CREATE INDEX audit_action_idx ON audit_log(action, at DESC);
CREATE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_immutable();

CREATE TABLE patient_id_profiles (
  patient_id uuid PRIMARY KEY REFERENCES patients(id),
  flags text[] NOT NULL DEFAULT '{}' CHECK (flags <@ ARRAY['no_fingerprint','visual_impairment','unconscious_or_emergency',
                                                           'no_id','non_verbal','hearing_impairment','cognitive_impairment']::text[]),
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE patient_guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  guardian_patient_id uuid REFERENCES patients(id),
  guardian_name text NOT NULL,
  relation text NOT NULL CHECK (relation IN ('mother','father','guardian','spouse','child','sibling','other')),
  phone_enc bytea, phone_bidx bytea,
  is_primary boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (guardian_patient_id IS NULL OR guardian_patient_id <> patient_id)
);
CREATE INDEX patient_guardians_patient_idx ON patient_guardians(patient_id);
CREATE INDEX patient_guardians_guardian_idx ON patient_guardians(guardian_patient_id);

CREATE TABLE patient_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  image_enc bytea NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  byte_size int NOT NULL CHECK (byte_size <= 307200),
  sha256 bytea NOT NULL,
  synthetic boolean NOT NULL DEFAULT false,
  consent_recorded boolean NOT NULL,
  captured_by uuid REFERENCES users(id),
  captured_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);
CREATE UNIQUE INDEX one_current_photo ON patient_photos(patient_id) WHERE retired_at IS NULL;

CREATE TABLE wristbands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  token text NOT NULL UNIQUE,
  issued_by uuid NOT NULL REFERENCES users(id),
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoke_reason text
);
CREATE UNIQUE INDEX one_active_wristband ON wristbands(patient_id) WHERE revoked_at IS NULL;

CREATE TYPE verif_context_t AS ENUM ('chart_open','med_admin','lab_sample','imaging','registration');
CREATE TYPE verif_result_t  AS ENUM ('verified','failed','overridden');
CREATE TABLE verification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  user_id uuid NOT NULL REFERENCES users(id),
  context verif_context_t NOT NULL,
  order_id uuid,
  entry text NOT NULL CHECK (entry IN ('wristband_scan','ward_board','search','order_list')),
  plan jsonb NOT NULL,
  steps jsonb NOT NULL,
  passes smallint NOT NULL,
  required_passes smallint NOT NULL,
  result verif_result_t NOT NULL,
  override_reason text,
  second_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz NOT NULL,
  CHECK (result <> 'overridden' OR length(override_reason) >= 10),
  CHECK (result <> 'verified' OR passes >= required_passes),
  CHECK (second_user_id IS NULL OR second_user_id <> user_id),
  UNIQUE (id, patient_id)
);
CREATE INDEX verification_events_lookup_idx ON verification_events(patient_id, user_id, created_at DESC);
CREATE INDEX verification_events_overrides_idx ON verification_events(created_at) WHERE result = 'overridden';

CREATE TYPE order_kind_t AS ENUM ('medication','lab','imaging');
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record_id uuid NOT NULL UNIQUE REFERENCES source_records(id),
  patient_id uuid REFERENCES patients(id),
  kind order_kind_t NOT NULL,
  code text NOT NULL,
  display text NOT NULL,
  dose text, route text, frequency text,
  indication_text text,
  ordered_by_name text,
  ordered_at timestamptz NOT NULL,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  UNIQUE (id, patient_id)
);
CREATE INDEX orders_patient_idx ON orders(patient_id, status, due_at);
ALTER TABLE verification_events ADD CONSTRAINT verification_events_order_fk FOREIGN KEY (order_id) REFERENCES orders(id);

CREATE TYPE watchdog_verdict_t AS ENUM ('pass','warn','block','hard_stop');
CREATE TABLE watchdog_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  present_patient_id uuid NOT NULL REFERENCES patients(id),
  verification_event_id uuid NOT NULL,
  verdict watchdog_verdict_t NOT NULL,
  kb_version text NOT NULL,
  engine_version text NOT NULL,
  context_hash bytea NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid REFERENCES users(id),
  acknowledged_at timestamptz,
  overridden_by uuid REFERENCES users(id),
  override_reason text,
  overridden_at timestamptz,
  FOREIGN KEY (verification_event_id, present_patient_id) REFERENCES verification_events(id, patient_id),
  CHECK (verdict <> 'hard_stop' OR overridden_by IS NULL),
  CHECK (overridden_by IS NULL OR length(override_reason) >= 10),
  UNIQUE (id, present_patient_id)
);
CREATE INDEX watchdog_runs_order_idx ON watchdog_runs(order_id, created_at DESC);
CREATE INDEX watchdog_runs_overridden_idx ON watchdog_runs(overridden_at) WHERE overridden_at IS NOT NULL;

CREATE TABLE watchdog_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES watchdog_runs(id),
  rule_code text NOT NULL,
  severity watchdog_verdict_t NOT NULL CHECK (severity <> 'pass'),
  message text NOT NULL,
  evidence jsonb NOT NULL,
  ai_explanation jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX watchdog_flags_run_idx ON watchdog_flags(run_id);

CREATE TABLE order_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  verification_event_id uuid NOT NULL,
  watchdog_run_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('med_given','med_withheld','sample_collected','imaging_done','not_done')),
  notes text,
  performed_by uuid NOT NULL REFERENCES users(id),
  performed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (order_id, patient_id) REFERENCES orders(id, patient_id),
  FOREIGN KEY (verification_event_id, patient_id) REFERENCES verification_events(id, patient_id),
  FOREIGN KEY (watchdog_run_id, patient_id) REFERENCES watchdog_runs(id, present_patient_id)
);
CREATE INDEX order_actions_order_idx ON order_actions(order_id);

-- A hard stop can never be acted on: enforced here as well as in the service.
CREATE FUNCTION order_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v watchdog_verdict_t;
BEGIN
  SELECT verdict INTO v FROM watchdog_runs WHERE id = NEW.watchdog_run_id;
  IF v = 'hard_stop' THEN RAISE EXCEPTION 'hard_stop run cannot be acted on' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_action_no_hard_stop BEFORE INSERT ON order_actions FOR EACH ROW EXECUTE FUNCTION order_action_guard();
