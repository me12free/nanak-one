-- Where a called patient should go, announced with the ticket ("Ticket A015, Room 2") instead of a surname.
ALTER TABLE service_points ADD COLUMN IF NOT EXISTS room text CHECK (room IS NULL OR length(room) BETWEEN 1 AND 40);
