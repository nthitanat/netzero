-- Courses: nine new tables (2026-12-17).
-- Design: docs/server/implementation-plans/2026-11-12-courses-api.md (Storage, Invariants)
-- Rollout: take and verify a database backup first, and apply 2026-12-17-community-profiles.sql before this
-- file: courses.community_id refers to communities. Apply this file before the NetZero API code that needs
-- these tables starts: its startup readiness check requires them. An API released before this file stays
-- healthy, because it does not read the course tables.
-- This file only creates tables: it changes no existing table, row or column, and it inserts no row. Courses
-- come from scripts/importGlocalCourses.js, not from a seed.
-- The definitions below match canonical CREATE files 36 to 44. Safe to apply twice.

-- Preflight: print the rows of the parent tables the new tables refer to.
SELECT COUNT(*) AS communities_rows FROM communities;
SELECT COUNT(*) AS users_rows FROM users;

-- A category groups courses on Glocal's course picker. `slug` is the address segment (`?category=<slug>`),
-- and `icon` is a lower-case icon name. A hidden category hides its courses; it starts hidden.
CREATE TABLE IF NOT EXISTS `course_categories` (
  `id` int NOT NULL AUTO_INCREMENT,
  `slug` varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `name_th` varchar(255) DEFAULT NULL,
  `name_en` varchar(255) DEFAULT NULL,
  `description_th` text,
  `description_en` text,
  `icon` varchar(50) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_categories_slug` (`slug`),
  KEY `idx_course_categories_public` (`is_published`, `sort_order`, `id`),
  CONSTRAINT `chk_course_categories_slug` CHECK (REGEXP_LIKE(`slug`, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c')),
  CONSTRAINT `chk_course_categories_icon` CHECK (REGEXP_LIKE(`icon`, '^[a-z0-9_]+$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- `public_id` is the address Glocal uses (`/courses/<public_id>`). A course starts unpublished, and a published
-- course needs a category. `community_id` is an optional owner: an archived community hides its courses.
-- `outline_kind` is generated: 'mini' for a mini course, otherwise 'curriculum'. course_sections and
-- course_mini_contents reference (id, outline_kind), so the database refuses sections under a mini course
-- and mini items under a full course, and refuses a change of kind while such children exist.
-- Every foreign key is RESTRICT: MySQL refuses a CHECK on a column whose foreign key has another action.
CREATE TABLE IF NOT EXISTS `courses` (
  `id` int NOT NULL AUTO_INCREMENT,
  `public_id` varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `category_id` int DEFAULT NULL,
  `community_id` int DEFAULT NULL,
  `delivery_type` enum('mini','local','external') NOT NULL,
  `title_th` varchar(255) DEFAULT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `summary_th` text,
  `summary_en` text,
  `level` enum('beginner','intermediate','advanced') DEFAULT NULL,
  `is_featured` tinyint(1) NOT NULL DEFAULT '0',
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `sort_order` int NOT NULL DEFAULT '0',
  `price_amount` decimal(10,2) DEFAULT NULL,
  `currency` char(3) NOT NULL DEFAULT 'THB',
  `rating` decimal(2,1) DEFAULT NULL,
  `duration_hours` smallint unsigned DEFAULT NULL,
  `duration_minutes` smallint unsigned DEFAULT NULL,
  `session_count` smallint unsigned DEFAULT NULL,
  `duration_label` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `outline_kind` varchar(10) GENERATED ALWAYS AS (if(`delivery_type` = 'mini', 'mini', 'curriculum')) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_courses_public_id` (`public_id`),
  UNIQUE KEY `uq_courses_outline` (`id`, `outline_kind`),
  KEY `idx_courses_category` (`category_id`, `is_published`, `sort_order`, `id`),
  KEY `idx_courses_community` (`community_id`, `is_published`, `sort_order`, `id`),
  CONSTRAINT `fk_courses_category` FOREIGN KEY (`category_id`)
    REFERENCES `course_categories` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_courses_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_courses_public_id` CHECK (REGEXP_LIKE(`public_id`, '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$', 'c')),
  CONSTRAINT `chk_courses_published_category` CHECK (`is_published` = 0 OR `category_id` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Every image reference from another course table is a (course_id, id) foreign key to this table,
-- so the database refuses a picture from another course. A course has at most one thumbnail and one banner.
CREATE TABLE IF NOT EXISTS `course_images` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `course_id` int NOT NULL,
  `role` enum('thumbnail','banner','video_thumbnail') NOT NULL,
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
  `fixed_role` varchar(20) GENERATED ALWAYS AS (if(`role` in ('thumbnail', 'banner'), `role`, NULL)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_images_fixed_role` (`course_id`, `fixed_role`),
  UNIQUE KEY `uq_course_images_course_id` (`course_id`, `id`),
  KEY `idx_course_images_role` (`course_id`, `role`, `display_position`),
  CONSTRAINT `fk_course_images_course` FOREIGN KEY (`course_id`)
    REFERENCES `courses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_course_images_uploaded_by` FOREIGN KEY (`uploaded_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row of long text per course. `learning_objectives` is a JSON array of text, and `instructor_links`
-- a JSON array of { kind, url }. The service checks every stored URL; no video has a stored embed URL.
CREATE TABLE IF NOT EXISTS `course_details` (
  `course_id` int NOT NULL,
  `thumbnail_image_id` bigint unsigned DEFAULT NULL,
  `banner_image_id` bigint unsigned DEFAULT NULL,
  `full_description_th` text,
  `full_description_en` text,
  `prerequisites_th` text,
  `prerequisites_en` text,
  `requirements_th` text,
  `requirements_en` text,
  `learning_objectives` json DEFAULT NULL,
  `instructor_name_th` varchar(255) DEFAULT NULL,
  `instructor_name_en` varchar(255) DEFAULT NULL,
  `instructor_title_th` varchar(255) DEFAULT NULL,
  `instructor_title_en` varchar(255) DEFAULT NULL,
  `instructor_affiliation` varchar(255) DEFAULT NULL,
  `instructor_bio_th` text,
  `instructor_bio_en` text,
  `instructor_links` json DEFAULT NULL,
  `has_certificate` tinyint(1) NOT NULL DEFAULT '0',
  `source_url` varchar(500) DEFAULT NULL,
  `intro_video_url` varchar(500) DEFAULT NULL,
  `intro_video_duration` varchar(50) DEFAULT NULL,
  `intro_video_is_external` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`course_id`),
  CONSTRAINT `fk_course_details_course` FOREIGN KEY (`course_id`)
    REFERENCES `courses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_course_details_thumbnail` FOREIGN KEY (`course_id`, `thumbnail_image_id`)
    REFERENCES `course_images` (`course_id`, `id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_course_details_banner` FOREIGN KEY (`course_id`, `banner_image_id`)
    REFERENCES `course_images` (`course_id`, `id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The languages a course is taught in, in display order.
CREATE TABLE IF NOT EXISTS `course_languages` (
  `course_id` int NOT NULL,
  `language_code` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`course_id`, `language_code`),
  KEY `idx_course_languages_code` (`language_code`, `course_id`),
  CONSTRAINT `fk_course_languages_course` FOREIGN KEY (`course_id`)
    REFERENCES `courses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Sections belong to full courses only: `outline_kind` is the constant 'curriculum', and the foreign key
-- (course_id, outline_kind) -> courses (id, outline_kind) refuses a mini course as the parent.
CREATE TABLE IF NOT EXISTS `course_sections` (
  `id` int NOT NULL AUTO_INCREMENT,
  `course_id` int NOT NULL,
  `outline_kind` varchar(10) GENERATED ALWAYS AS ('curriculum') STORED NOT NULL,
  `section_key` varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `title_th` varchar(255) DEFAULT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `duration_label` varchar(100) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_sections_key` (`course_id`, `section_key`),
  UNIQUE KEY `uq_course_sections_course_id` (`course_id`, `id`),
  CONSTRAINT `fk_course_sections_course` FOREIGN KEY (`course_id`, `outline_kind`)
    REFERENCES `courses` (`id`, `outline_kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- A lesson outline in a section of the same course: (course_id, section_id) -> course_sections.
CREATE TABLE IF NOT EXISTS `course_lessons` (
  `id` int NOT NULL AUTO_INCREMENT,
  `course_id` int NOT NULL,
  `section_id` int NOT NULL,
  `lesson_key` varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `title_th` varchar(255) DEFAULT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `lesson_type` enum('video','reading','quiz') NOT NULL,
  `duration_label` varchar(100) DEFAULT NULL,
  `is_preview` tinyint(1) NOT NULL DEFAULT '0',
  `sort_order` int NOT NULL DEFAULT '0',
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_lessons_key` (`course_id`, `lesson_key`),
  KEY `idx_course_lessons_section` (`section_id`, `sort_order`, `id`),
  CONSTRAINT `fk_course_lessons_section` FOREIGN KEY (`course_id`, `section_id`)
    REFERENCES `course_sections` (`course_id`, `id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Playable or readable content of a lesson. No row exists yet (created empty in phase 1).
-- `video_key` is the 11-character YouTube id; a video has no body and a reading has no video.
CREATE TABLE IF NOT EXISTS `course_lesson_contents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `lesson_id` int NOT NULL,
  `position` int unsigned NOT NULL,
  `content_type` enum('video','reading') NOT NULL,
  `video_provider` enum('youtube') DEFAULT NULL,
  `video_key` varchar(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `body_th` text,
  `body_en` text,
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_lesson_contents_position` (`lesson_id`, `position`),
  CONSTRAINT `fk_course_lesson_contents_lesson` FOREIGN KEY (`lesson_id`)
    REFERENCES `course_lessons` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_course_lesson_contents_key` CHECK (REGEXP_LIKE(`video_key`, '^[A-Za-z0-9_-]{11}$', 'c')),
  CONSTRAINT `chk_course_lesson_contents_type` CHECK (
    (`content_type` = 'video' AND `video_provider` IS NOT NULL AND `video_key` IS NOT NULL
       AND `body_th` IS NULL AND `body_en` IS NULL)
    OR (`content_type` = 'reading' AND `video_key` IS NULL
       AND (`body_th` IS NOT NULL OR `body_en` IS NOT NULL))
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The ordered public items of a mini course: a video or a reading. `outline_kind` is the constant 'mini',
-- and the foreign key (course_id, outline_kind) -> courses (id, outline_kind) refuses a full course as the parent.
-- `video_key` is the 11-character YouTube id; a video has no body and a reading has no video.
CREATE TABLE IF NOT EXISTS `course_mini_contents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `course_id` int NOT NULL,
  `outline_kind` varchar(10) GENERATED ALWAYS AS ('mini') STORED NOT NULL,
  `position` int unsigned NOT NULL,
  `content_type` enum('video','reading') NOT NULL,
  `video_provider` enum('youtube') DEFAULT NULL,
  `video_key` varchar(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `video_thumbnail_image_id` bigint unsigned DEFAULT NULL,
  `duration_label` varchar(100) DEFAULT NULL,
  `body_th` text,
  `body_en` text,
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_course_mini_contents_position` (`course_id`, `position`),
  CONSTRAINT `fk_course_mini_contents_course` FOREIGN KEY (`course_id`, `outline_kind`)
    REFERENCES `courses` (`id`, `outline_kind`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_course_mini_contents_thumbnail` FOREIGN KEY (`course_id`, `video_thumbnail_image_id`)
    REFERENCES `course_images` (`course_id`, `id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_course_mini_contents_key` CHECK (REGEXP_LIKE(`video_key`, '^[A-Za-z0-9_-]{11}$', 'c')),
  CONSTRAINT `chk_course_mini_contents_type` CHECK (
    (`content_type` = 'video' AND `video_provider` IS NOT NULL AND `video_key` IS NOT NULL
       AND `body_th` IS NULL AND `body_en` IS NULL)
    OR (`content_type` = 'reading' AND `video_key` IS NULL AND `video_thumbnail_image_id` IS NULL
       AND (`body_th` IS NOT NULL OR `body_en` IS NOT NULL))
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
