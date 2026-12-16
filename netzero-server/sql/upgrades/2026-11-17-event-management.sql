-- Assign organizers of existing events from independently verified records.
-- Keep absent assignments NULL. Participation does not confer management.
ALTER TABLE events
  ADD COLUMN organizer_user_id int DEFAULT NULL AFTER organizer,
  ADD KEY idx_events_organizer_user_id (organizer_user_id),
  ADD CONSTRAINT fk_events_organizer FOREIGN KEY (organizer_user_id) REFERENCES users (id) ON DELETE SET NULL;
