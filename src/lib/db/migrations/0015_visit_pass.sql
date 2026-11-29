-- Digital visit pass sent by SMS: rows exist only to rate-limit sends; the pass itself is a signed code, never stored.
CREATE TABLE IF NOT EXISTS visit_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL REFERENCES opd_visits(id),
  sent_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_passes_visit_recent ON visit_passes(visit_id, created_at DESC);
