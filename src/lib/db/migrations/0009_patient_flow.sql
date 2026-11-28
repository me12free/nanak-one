-- Bed moves, handover notes and follow-up appointments. Additive only.
ALTER TABLE wards ADD COLUMN IF NOT EXISTS bed_count int NOT NULL DEFAULT 24 CHECK (bed_count BETWEEN 1 AND 200);

CREATE TABLE IF NOT EXISTS admission_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admission_id uuid NOT NULL REFERENCES admissions(id),
  previous_admission_id uuid REFERENCES admissions(id),
  patient_id uuid NOT NULL REFERENCES patients(id),
  from_ward_id uuid NOT NULL REFERENCES wards(id),
  from_bed text NOT NULL,
  to_ward_id uuid NOT NULL REFERENCES wards(id),
  to_bed text NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  moved_by uuid NOT NULL REFERENCES users(id),
  moved_at timestamptz NOT NULL DEFAULT now(),
  handover jsonb
);
CREATE INDEX IF NOT EXISTS admission_moves_patient_idx ON admission_moves(patient_id, moved_at DESC);

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  admission_id uuid REFERENCES admissions(id),
  appt_date date NOT NULL,
  service_point text NOT NULL CHECK (length(service_point) BETWEEN 1 AND 40),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','arrived','missed')),
  ticket_id uuid REFERENCES queue_tickets(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  arrived_at timestamptz
);
CREATE INDEX IF NOT EXISTS appointments_day_idx ON appointments(service_point, appt_date, status);
CREATE INDEX IF NOT EXISTS appointments_patient_idx ON appointments(patient_id, appt_date DESC);

CREATE TABLE IF NOT EXISTS discharge_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admission_id uuid NOT NULL REFERENCES admissions(id),
  patient_id uuid NOT NULL REFERENCES patients(id),
  body jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
