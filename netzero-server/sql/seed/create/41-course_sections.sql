-- Fresh schema: course_sections. Apply CREATE files in numeric order.
-- Sections belong to full courses only: `outline_kind` is the constant 'curriculum', and the foreign key
-- (course_id, outline_kind) -> courses (id, outline_kind) refuses a mini course as the parent.
CREATE TABLE `course_sections` (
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
