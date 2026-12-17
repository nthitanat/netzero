-- Fresh schema: course_categories. Apply CREATE files in numeric order.
-- A category groups courses on Glocal's course picker. `slug` is the address segment (`?category=<slug>`),
-- and `icon` is a lower-case icon name. A hidden category hides its courses; it starts hidden.
CREATE TABLE `course_categories` (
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
