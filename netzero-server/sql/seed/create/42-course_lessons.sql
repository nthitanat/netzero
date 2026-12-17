-- Fresh schema: course_lessons. Apply CREATE files in numeric order.
-- A lesson outline in a section of the same course: (course_id, section_id) -> course_sections.
CREATE TABLE `course_lessons` (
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
