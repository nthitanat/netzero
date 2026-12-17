-- Fresh schema: course_images. Apply CREATE files in numeric order.
-- Every image reference from another course table is a (course_id, id) foreign key to this table,
-- so the database refuses a picture from another course. A course has at most one thumbnail and one banner.
CREATE TABLE `course_images` (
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
