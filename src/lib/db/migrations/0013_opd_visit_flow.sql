-- Outpatient visit flow: one visit per patient per day moves through linked stage queues under one ticket label.
ALTER TYPE role_t ADD VALUE IF NOT EXISTS 'pharmacist';

ALTER TABLE service_points ADD COLUMN IF NOT EXISTS stage text
  CHECK (stage IS NULL OR stage IN ('registration','triage','consultation','lab','pharmacy'));
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS sort_order int NOT NULL DEFAULT 100;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS wait_target_min int NOT NULL DEFAULT 30 CHECK (wait_target_min BETWEEN 1 AND 480);
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS paused_by uuid REFERENCES users(id);
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS pause_reason text CHECK (pause_reason IS NULL OR length(pause_reason) BETWEEN 3 AND 200);

INSERT INTO service_points (code, name, room, stage, sort_order) VALUES
  ('REG', 'Registration', 'Registration desk', 'registration', 10),
  ('TRIAGE', 'Triage', 'Triage desk 1', 'triage', 20),
  ('CONSULT-1', 'Consultation room 1', 'Consultation room 1', 'consultation', 31),
  ('CONSULT-2', 'Consultation room 2', 'Consultation room 2', 'consultation', 32),
  ('CONSULT-3', 'Consultation room 3', 'Consultation room 3', 'consultation', 33),
  ('LAB', 'Laboratory', 'Laboratory', 'lab', 40),
  ('PHARMACY', 'Pharmacy', 'Pharmacy window', 'pharmacy', 50)
ON CONFLICT (code) DO UPDATE SET stage = EXCLUDED.stage, sort_order = EXCLUDED.sort_order,
  room = COALESCE(service_points.room, EXCLUDED.room);

CREATE TABLE IF NOT EXISTS opd_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  service_day date NOT NULL DEFAULT current_date,
  ticket_no int NOT NULL,
  ticket_label text NOT NULL CHECK (ticket_label ~ '^[A-Z][0-9]{3,4}$'),
  stage text NOT NULL CHECK (stage IN ('registration','triage','consultation','lab','pharmacy','done')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','left','cancelled')),
  priority text CHECK (priority IS NULL OR priority IN ('emergency','pregnant','elderly','disability','child_under5')),
  priority_note text CHECK (priority_note IS NULL OR length(priority_note) <= 200),
  consult_point text REFERENCES service_points(code),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by uuid REFERENCES users(id),
  end_reason text CHECK (end_reason IS NULL OR length(end_reason) BETWEEN 3 AND 300),
  CHECK ((status = 'active') = (ended_at IS NULL)),
  UNIQUE (service_day, ticket_label)
);
CREATE UNIQUE INDEX IF NOT EXISTS opd_visits_one_active ON opd_visits(patient_id, service_day) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS opd_visits_day_idx ON opd_visits(service_day, status, stage);

ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_status_check;
ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_status_check
  CHECK (status IN ('waiting','called','in_service','served','no_show','missed','transferred','left','cancelled'));
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS visit_id uuid REFERENCES opd_visits(id);
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS stage text
  CHECK (stage IS NULL OR stage IN ('registration','triage','consultation','lab','pharmacy'));
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS queue_pos double precision;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS stage_arrived_at timestamptz;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS last_called_at timestamptz;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS announce_count int NOT NULL DEFAULT 0;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS recall_count int NOT NULL DEFAULT 0;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS identity_fail_count int NOT NULL DEFAULT 0;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS started_verification_id uuid REFERENCES verification_events(id);
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS missed_at timestamptz;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS priority text
  CHECK (priority IS NULL OR priority IN ('emergency','pregnant','elderly','disability','child_under5'));
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS from_ticket_id uuid REFERENCES queue_tickets(id);
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS arrival_reason text CHECK (arrival_reason IS NULL OR length(arrival_reason) BETWEEN 3 AND 300);
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS skip_reason text CHECK (skip_reason IS NULL OR length(skip_reason) BETWEEN 3 AND 300);
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS close_reason text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 3 AND 300);
CREATE UNIQUE INDEX IF NOT EXISTS queue_tickets_one_open_per_visit ON queue_tickets(visit_id)
  WHERE visit_id IS NOT NULL AND status IN ('waiting','called','in_service','missed');
CREATE INDEX IF NOT EXISTS queue_tickets_day_idx ON queue_tickets(service_day, service_point, status);
CREATE INDEX IF NOT EXISTS queue_tickets_visit_idx ON queue_tickets(visit_id, created_at);
