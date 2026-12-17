-- Fresh schema: course_languages. Apply CREATE files in numeric order.
-- The languages a course is taught in, in display order.
CREATE TABLE `course_languages` (
  `course_id` int NOT NULL,
  `language_code` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`course_id`, `language_code`),
  KEY `idx_course_languages_code` (`language_code`, `course_id`),
  CONSTRAINT `fk_course_languages_course` FOREIGN KEY (`course_id`)
    REFERENCES `courses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
