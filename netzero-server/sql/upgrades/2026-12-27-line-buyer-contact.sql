-- LINE buyer contact details: two optional columns on line_account_links and one on line_link_changes (2026-12-27).
-- Plan: docs/server/implementation-plans/2026-12-27-line-buyer-contact-details-implementation.md
-- `display_name` is the person's LINE name, refreshed when they sign in with LINE. `contact_line_id` is the
-- LINE ID the person typed for sellers; it is not LINE's internal user id, which stays in `line_user_id`.
-- `copied_contact_fields` lists the user fields a connect filled in, so undo and unlink clear only those. NULL
-- (every connect made before this file) means nothing was copied.
-- Rollout: take and verify a database backup first. Apply this file after 2026-12-18-line-assistant.sql and
-- before the NetZero API code that reads these columns starts: that API refuses to start without them. The
-- previous API keeps working with the columns present, so a code rollback leaves them in place.
-- It adds only the missing columns and changes no row. Safe to apply twice, and safe to run again after a
-- partial run. The definitions match canonical CREATE files 45 and 46.

-- Preflight: print the rows that keep their values.
SELECT COUNT(*) AS line_account_links_rows FROM line_account_links;

-- MySQL has no ADD COLUMN IF NOT EXISTS, so each column is added only when it is missing.
SET @add_display_name = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'line_account_links' AND COLUMN_NAME = 'display_name') = 0,
  'ALTER TABLE line_account_links ADD COLUMN display_name VARCHAR(100) NULL AFTER linked_at',
  'DO 0');
PREPARE add_display_name FROM @add_display_name;
EXECUTE add_display_name;
DEALLOCATE PREPARE add_display_name;

SET @add_contact_line_id = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'line_account_links' AND COLUMN_NAME = 'contact_line_id') = 0,
  'ALTER TABLE line_account_links ADD COLUMN contact_line_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER display_name',
  'DO 0');
PREPARE add_contact_line_id FROM @add_contact_line_id;
EXECUTE add_contact_line_id;
DEALLOCATE PREPARE add_contact_line_id;

SET @add_copied_contact_fields = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'line_link_changes' AND COLUMN_NAME = 'copied_contact_fields') = 0,
  'ALTER TABLE line_link_changes ADD COLUMN copied_contact_fields JSON NULL AFTER undone_at',
  'DO 0');
PREPARE add_copied_contact_fields FROM @add_copied_contact_fields;
EXECUTE add_copied_contact_fields;
DEALLOCATE PREPARE add_copied_contact_fields;
