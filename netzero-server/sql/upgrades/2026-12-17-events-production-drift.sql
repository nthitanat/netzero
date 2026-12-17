-- Events and products drift fix (2026-12-17, design C16). Written for production. It is also safe for an
-- existing non-production database built from the older canonical seed (before the 2026-12-17 canonical
-- files), which has the same drift, and harmless on one built from the current canonical files.
-- Production's events and products predate the canonical tables (2026-12-16 merge record, finding 1):
-- status lacks `completed`, event_date and registration_deadline are DATE, created_at and updated_at
-- have no defaults, and both tables are utf8mb3. This file makes them match canonical files 02 and 03.
-- It changes no row's data: status values stay (events 4 and 5 remain `inactive`), DATE values become
-- midnight DATETIME values, and Thai text keeps its bytes under utf8mb4.
-- Rollout: take and verify a database backup first; rehearse on a restored copy. Apply before
-- 2026-12-17-community-profiles.sql and before the API release. Safe to apply twice.

-- Preflight: print the rows this file rewrites.
SELECT COUNT(*) AS events_rows FROM events;
SELECT COUNT(*) AS products_rows FROM products;
SELECT status, COUNT(*) AS events_by_status FROM events GROUP BY status;

ALTER TABLE `events`
  MODIFY COLUMN `event_date` datetime NOT NULL,
  MODIFY COLUMN `registration_deadline` datetime DEFAULT NULL,
  MODIFY COLUMN `status` enum('active','inactive','cancelled','completed') DEFAULT 'active',
  MODIFY COLUMN `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  MODIFY COLUMN `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

ALTER TABLE `products`
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CONVERT widens every TEXT column to MEDIUMTEXT; put them back to the canonical TEXT. Existing
-- values are far below 64 KB, so no value changes.
ALTER TABLE `events` MODIFY COLUMN `description` text;
ALTER TABLE `products` MODIFY COLUMN `description` text, MODIFY COLUMN `address` text;

-- Postflight: the same rows.
SELECT COUNT(*) AS events_rows_after FROM events;
SELECT COUNT(*) AS products_rows_after FROM products;
