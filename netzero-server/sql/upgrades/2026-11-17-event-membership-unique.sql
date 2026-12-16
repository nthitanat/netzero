-- Review and reconcile existing duplicate memberships before running the ALTER.
-- SELECT user_id, event_id, COUNT(*) FROM user_events GROUP BY user_id, event_id HAVING COUNT(*) > 1;
-- The ALTER fails without deduplicating data when duplicate groups still exist.
ALTER TABLE user_events
  DROP INDEX unique_user_event,
  ADD UNIQUE KEY unique_user_event (user_id, event_id);
