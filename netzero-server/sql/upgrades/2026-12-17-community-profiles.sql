-- Community profiles: new tables and the community_members rebuild (2026-12-17).
-- Design: docs/server/implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md (5.1-5.4, 5.6)
-- Rollout: take and verify a database backup first, and apply 2026-12-17-events-production-drift.sql
-- before this file. Apply this file before the NetZero API code that needs these tables starts: its
-- startup readiness check requires them. The last section moves the retirement table:
-- product_image_retirements becomes image_retirements, with its rows kept.
-- Production has no community_members rows today; a database that has some keeps them: each gains
-- an id and keeps its community_id, user_id and role. photo_url is dropped; no row has one in
-- production (member photos were Glocal asset paths for development fixtures only).
-- The definitions below match canonical CREATE files 28, 29 and 31 to 35. Safe to apply twice.

-- Preflight: print the rows this file touches.
SELECT COUNT(*) AS community_members_rows FROM community_members;
SELECT COUNT(*) AS communities_rows FROM communities;
-- photo_url is dropped below. Count the values it holds first (the column is gone after a first run).
SET @has_photo_url = (
  SELECT COUNT(*) > 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members' AND COLUMN_NAME = 'photo_url'
);
SET @statement = IF(@has_photo_url,
  'SELECT COUNT(*) AS community_members_with_photo_url FROM community_members WHERE photo_url IS NOT NULL',
  'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;
-- The retirement rows to move (the table is gone after a finished run, or on a database without it).
SET @has_old_retirements = (
  SELECT COUNT(*) > 0 FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_image_retirements'
);
SET @statement = IF(@has_old_retirements,
  'SELECT COUNT(*) AS product_image_retirements_rows FROM product_image_retirements', 'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;
-- community_images is created first: community_members and the other tables refer to it.
-- Every image reference from another community table is a (community_id, id) foreign key to this table,
-- so the database refuses a picture from another community.
CREATE TABLE IF NOT EXISTS `community_images` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `role` enum('cover','gallery','timeline','person','video_thumbnail') NOT NULL,
  `display_position` int unsigned DEFAULT NULL,
  `relative_path` varchar(1024) NOT NULL,
  `mime_type` varchar(100) NOT NULL,
  `size_bytes` bigint unsigned NOT NULL,
  `width` int unsigned DEFAULT NULL,
  `height` int unsigned DEFAULT NULL,
  `alt_th` varchar(255) DEFAULT NULL,
  `alt_en` varchar(255) DEFAULT NULL,
  `version` bigint unsigned NOT NULL DEFAULT '1',
  `uploaded_by` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `fixed_role` varchar(20) GENERATED ALWAYS AS ((case when (`role` = 'cover') then `role` end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_images_fixed_role` (`community_id`, `fixed_role`),
  UNIQUE KEY `uq_community_images_community_id` (`community_id`, `id`),
  KEY `idx_community_images_role` (`community_id`, `role`, `display_position`),
  CONSTRAINT `fk_community_images_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_images_uploaded_by` FOREIGN KEY (`uploaded_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_community_images_position` CHECK ((`role` = 'gallery') = (`display_position` IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One page of content per community; `version` is the optimistic-concurrency token for edits.
CREATE TABLE IF NOT EXISTS `community_profiles` (
  `community_id` int NOT NULL,
  `tagline_th` varchar(255) DEFAULT NULL,
  `tagline_en` varchar(255) DEFAULT NULL,
  `story_th` text,
  `story_en` text,
  `story_details_th` text,
  `story_details_en` text,
  `schedule_th` varchar(255) DEFAULT NULL,
  `schedule_en` varchar(255) DEFAULT NULL,
  `established_year` smallint unsigned DEFAULT NULL,
  `registration_open` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_status` enum('draft','published') NOT NULL DEFAULT 'draft',
  `published_at` timestamp NULL DEFAULT NULL,
  `published_by` int DEFAULT NULL,
  `is_featured` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_order` int NOT NULL DEFAULT '0',
  `version` int unsigned NOT NULL DEFAULT '1',
  `updated_by` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`community_id`),
  KEY `idx_community_profiles_glocal` (`glocal_status`, `glocal_order`),
  CONSTRAINT `fk_community_profiles_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_profiles_published_by` FOREIGN KEY (`published_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_profiles_updated_by` FOREIGN KEY (`updated_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `community_timeline_items` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `period_label` varchar(40) NOT NULL,
  `title_th` varchar(255) NOT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `description_th` text,
  `description_en` text,
  `image_id` bigint unsigned DEFAULT NULL,
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_community_timeline_position` (`community_id`, `display_position`),
  CONSTRAINT `fk_community_timeline_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_timeline_image` FOREIGN KEY (`community_id`, `image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- `video_key` is the 11-character YouTube id; the service builds every URL from it.
CREATE TABLE IF NOT EXISTS `community_videos` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `provider` enum('youtube') NOT NULL DEFAULT 'youtube',
  `video_key` varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `title_th` varchar(255) NOT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `thumbnail_image_id` bigint unsigned DEFAULT NULL,
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_videos_key` (`community_id`, `provider`, `video_key`),
  KEY `idx_community_videos_position` (`community_id`, `display_position`),
  CONSTRAINT `fk_community_videos_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_videos_thumbnail` FOREIGN KEY (`community_id`, `thumbnail_image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_community_videos_key` CHECK (REGEXP_LIKE(`video_key`, '^[A-Za-z0-9_-]{11}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- `kind` is checked by the validator, not an enum, so a new kind needs no schema change.
CREATE TABLE IF NOT EXISTS `community_links` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `kind` varchar(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `value` varchar(500) NOT NULL,
  `label_th` varchar(100) DEFAULT NULL,
  `label_en` varchar(100) DEFAULT NULL,
  `is_public` tinyint(1) NOT NULL DEFAULT '1',
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_community_links_public` (`community_id`, `is_public`, `display_position`),
  CONSTRAINT `fk_community_links_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Rebuild community_members in place, in two guarded steps (a second run does nothing, and a run
-- after a failure between the steps finishes the job). The user foreign key becomes RESTRICT: a CHECK
-- may not use a column with a CASCADE or SET NULL action. MySQL 8.0 refuses to drop and re-add a
-- constraint name in one ALTER, so the old one is dropped first.
-- The foreign key is only dropped while the rebuild is still pending (no id column yet): once the
-- rebuild has run, the key is part of the new table and a second run must leave it alone.
SET @drop_user_fk = (
  SELECT COUNT(*) > 0 FROM information_schema.REFERENTIAL_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members'
    AND CONSTRAINT_NAME = 'fk_community_members_user' AND DELETE_RULE <> 'RESTRICT'
) AND NOT EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members' AND COLUMN_NAME = 'id'
);
SET @statement = IF(@drop_user_fk,
  'ALTER TABLE `community_members` DROP FOREIGN KEY `fk_community_members_user`', 'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;

SET @needs_rebuild = (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members' AND COLUMN_NAME = 'id'
);
SET @statement = IF(@needs_rebuild, '
ALTER TABLE `community_members`
  DROP PRIMARY KEY,
  ADD COLUMN `id` int NOT NULL AUTO_INCREMENT FIRST,
  ADD PRIMARY KEY (`id`),
  MODIFY COLUMN `user_id` int DEFAULT NULL,
  ADD COLUMN `is_leader` tinyint(1) NOT NULL DEFAULT 0 AFTER `role`,
  ADD COLUMN `occupation_th` varchar(255) DEFAULT NULL AFTER `title_en`,
  ADD COLUMN `occupation_en` varchar(255) DEFAULT NULL AFTER `occupation_th`,
  ADD COLUMN `cu_alumni` tinyint(1) DEFAULT NULL AFTER `expertise`,
  ADD COLUMN `cu_details` json DEFAULT NULL AFTER `cu_alumni`,
  DROP COLUMN `photo_url`,
  ADD COLUMN `photo_image_id` bigint unsigned DEFAULT NULL AFTER `cu_details`,
  ADD COLUMN `linked_by` int DEFAULT NULL AFTER `added_by`,
  ADD COLUMN `linked_at` timestamp NULL DEFAULT NULL AFTER `linked_by`,
  ADD UNIQUE KEY `uq_community_members_user` (`community_id`, `user_id`),
  ADD UNIQUE KEY `uq_community_members_community_id` (`community_id`, `id`),
  ADD KEY `idx_community_members_glocal` (`community_id`, `show_on_glocal`, `display_order`),
  ADD CONSTRAINT `fk_community_members_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`id`) ON DELETE RESTRICT,
  ADD CONSTRAINT `fk_community_members_linked_by` FOREIGN KEY (`linked_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `fk_community_members_photo` FOREIGN KEY (`community_id`, `photo_image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT,
  ADD CONSTRAINT `chk_community_members_head_account` CHECK (`role` <> ''head'' OR `user_id` IS NOT NULL),
  ADD CONSTRAINT `chk_community_members_identity` CHECK (
    `user_id` IS NOT NULL OR COALESCE(`display_name_th`, `display_name_en`) IS NOT NULL
  )', 'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;

-- Generic image retirement: image_retirements replaces product_image_retirements. The old rows are
-- copied with their ids and flags as resource = 'product'. The old table is dropped only when every
-- old row has an identical row in the new one; otherwise the file stops with an error and leaves
-- both tables as they are, because a row may never be lost (a run that stopped after creating the
-- new table, followed by new retirements, can reuse an id). Each step is guarded, so a database
-- without the old table, or one where an earlier run stopped before the drop, ends in the same state.
CREATE TABLE IF NOT EXISTS `image_retirements` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `resource` enum('product','community') NOT NULL,
  `resource_id` int NOT NULL,
  `relative_path` varchar(1024) NOT NULL,
  `delete_after` datetime NOT NULL,
  `needs_review` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_image_retirements_due` (`needs_review`, `delete_after`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SET @has_old_retirements = (
  SELECT COUNT(*) > 0 FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_image_retirements'
);
SET @statement = IF(@has_old_retirements, '
INSERT IGNORE INTO `image_retirements`
  (`id`, `resource`, `resource_id`, `relative_path`, `delete_after`, `needs_review`)
SELECT `id`, ''product'', `product_id`, `relative_path`, `delete_after`, `needs_review`
FROM `product_image_retirements`', 'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;

SET @unmoved_retirements = 0;
SET @statement = IF(@has_old_retirements, '
SELECT COUNT(*) INTO @unmoved_retirements
FROM `product_image_retirements` old_row
LEFT JOIN `image_retirements` new_row
  ON new_row.`id` = old_row.`id` AND new_row.`resource` = ''product''
  AND new_row.`resource_id` = old_row.`product_id`
  AND new_row.`relative_path` = old_row.`relative_path`
  AND new_row.`delete_after` = old_row.`delete_after`
  AND new_row.`needs_review` = old_row.`needs_review`
WHERE new_row.`id` IS NULL', 'DO 0');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;

-- MySQL cannot SIGNAL from a prepared statement, so the stop is a deliberate error: reading a table
-- whose name is the message ("Table '...upgrade_stopped_old_retirement_rows_not_copied' doesn't exist").
SET @statement = IF(@unmoved_retirements > 0,
  'SELECT 1 FROM `upgrade_stopped_old_retirement_rows_not_copied`',
  'DROP TABLE IF EXISTS `product_image_retirements`');
PREPARE step FROM @statement;
EXECUTE step;
DEALLOCATE PREPARE step;

-- Postflight: the rows are still there.
SELECT COUNT(*) AS community_members_rows_after FROM community_members;
SELECT COUNT(*) AS image_retirements_rows_after FROM image_retirements;
