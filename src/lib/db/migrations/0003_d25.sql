CREATE TABLE service_points (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9-]{2,20}$'),
  name text NOT NULL
);

ALTER TABLE queue_tickets ADD COLUMN ticket_label text;
UPDATE queue_tickets SET ticket_label = 'A' || lpad(ticket_no::text, 3, '0') WHERE ticket_label IS NULL;
ALTER TABLE queue_tickets ALTER COLUMN ticket_label SET NOT NULL;

ALTER TABLE consistency_flags ADD COLUMN touchpoint text;
ALTER TABLE consistency_flags ADD COLUMN recommended_action text
  CHECK (recommended_action IS NULL OR recommended_action IN ('allow','warn','hold','ask_identifier','review'));
ALTER TABLE consistency_flags ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
CREATE INDEX consistency_flags_touchpoint_idx ON consistency_flags(touchpoint);

-- Service-to-service events from the HMIS. event_id makes delivery idempotent and blocks replays.
CREATE TABLE hmis_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  touchpoint text NOT NULL,
  source_record_id uuid REFERENCES source_records(id),
  patient_id uuid REFERENCES patients(id),
  decision text NOT NULL CHECK (decision IN ('allow','warn','hold')),
  response jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hmis_events_received_idx ON hmis_events(received_at DESC);
