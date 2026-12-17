-- Events and products drift fix (2026-12-17, design C16). Written for production. It is also safe
-- on a non-production database built from the canonical files before 2026-12-17 (its events.status
-- lacks `inactive`) and harmless on one built from the current canonical files.
--
-- Production's events and products predate the canonical tables (2026-12-16 merge record, finding
-- 1). Their real definitions (the 2026-12-16 backup, plus the 2026-11-17 and 2026-12-16 upgrades
-- applied that day): events.status lacks `completed`; event_date and registration_deadline are
-- DATE; created_at and updated_at are DATETIME with no default; max_participants defaults to NULL;
-- contact_phone is varchar(50); both tables are utf8mb3.
--
-- What this file changes, without changing any stored value:
--   * status gains `completed`. Every row keeps its status; events 4 and 5 stay `inactive`.
--   * event_date and registration_deadline become DATETIME: a DATE becomes midnight of the same day.
--     No time zone is involved.
--   * created_at and updated_at keep their type and only gain DEFAULT CURRENT_TIMESTAMP (updated_at
--     also ON UPDATE CURRENT_TIMESTAMP). The type is read from information_schema and written back
--     as it is, because a DATETIME to TIMESTAMP conversion reads every value in the session's time
--     zone and would rewrite the stored instants.
--   * max_participants defaults to 0 for new rows. This is a metadata-only change
--     (ALGORITHM=INSTANT refuses anything else); existing NULL values stay NULL.
--   * Both tables convert to utf8mb4 (Thai text keeps its bytes); TEXT columns stay TEXT.
--
-- Accepted remaining drift from the canonical files 02 and 03 (design C16): in production
-- created_at and updated_at stay DATETIME (canonical TIMESTAMP), contact_phone stays varchar(50)
-- (canonical varchar(20); a column is never shrunk) and isRecommended stays after updated_at. The
-- API needs none of these to match.
--
-- Rollout: take and verify a database backup first; rehearse on a restored copy. Apply before
-- 2026-12-17-community-profiles.sql and before the API release. Safe to apply twice.

-- Preflight: the time zones this file runs in, the column types it found and the rows it keeps.
SELECT @@global.time_zone AS global_time_zone, @@session.time_zone AS session_time_zone;
SET @created_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'events' AND COLUMN_NAME = 'created_at');
SET @updated_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'events' AND COLUMN_NAME = 'updated_at');
SELECT @created_type AS events_created_at_type, @updated_type AS events_updated_at_type;
-- Stops the file ("Subquery returns more than 1 row") unless both are plain DATETIME or TIMESTAMP.
SELECT IF(@created_type IN ('datetime', 'timestamp') AND @updated_type IN ('datetime', 'timestamp'),
  1, (SELECT 1 UNION SELECT 2)) AS timestamp_types_known;
SELECT COUNT(*) AS events_rows FROM events;
SELECT COUNT(*) AS products_rows FROM products;
SELECT status, COUNT(*) AS events_by_status FROM events GROUP BY status;

SET @events_alter = CONCAT(
  'ALTER TABLE `events` ',
  'MODIFY COLUMN `event_date` datetime NOT NULL, ',
  'MODIFY COLUMN `registration_deadline` datetime DEFAULT NULL, ',
  'MODIFY COLUMN `status` enum(''active'',''inactive'',''cancelled'',''completed'') DEFAULT ''active'', ',
  'MODIFY COLUMN `created_at` ', @created_type, ' NULL DEFAULT CURRENT_TIMESTAMP, ',
  'MODIFY COLUMN `updated_at` ', @updated_type,
  ' NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, ',
  'CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
PREPARE events_alter FROM @events_alter;
EXECUTE events_alter;
DEALLOCATE PREPARE events_alter;

ALTER TABLE `events` ALTER COLUMN `max_participants` SET DEFAULT 0, ALGORITHM=INSTANT;

ALTER TABLE `products`
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CONVERT widens every TEXT column to MEDIUMTEXT; put them back to the canonical TEXT. Existing
-- values are far below 64 KB, so no value changes.
ALTER TABLE `events` MODIFY COLUMN `description` text;
ALTER TABLE `products` MODIFY COLUMN `description` text, MODIFY COLUMN `address` text;

-- Postflight: the same rows.
SELECT COUNT(*) AS events_rows_after FROM events;
SELECT COUNT(*) AS products_rows_after FROM products;
SELECT status, COUNT(*) AS events_by_status_after FROM events GROUP BY status;
