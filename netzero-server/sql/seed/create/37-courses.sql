-- Fresh schema: courses. Apply CREATE files in numeric order.
-- `public_id` is the address Glocal uses (`/courses/<public_id>`). A course starts unpublished, and a published
-- course needs a category. `community_id` is an optional owner: an archived community hides its courses.
-- `outline_kind` is generated: 'mini' for a mini course, otherwise 'curriculum'. course_sections and
-- course_mini_contents reference (id, outline_kind), so the database refuses sections under a mini course
-- and mini items under a full course, and refuses a change of kind while such children exist.
-- Every foreign key is RESTRICT: MySQL refuses a CHECK on a column whose foreign key has another action.
CREATE TABLE `courses` (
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
