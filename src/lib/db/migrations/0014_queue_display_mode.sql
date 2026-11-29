-- What the public waiting-room display may show per service point. Ticket only unless staff choose otherwise.
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS display_mode text NOT NULL DEFAULT 'ticket_only'
  CHECK (display_mode IN ('ticket_only','ticket_first_name'));
