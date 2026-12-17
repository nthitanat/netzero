-- Fresh schema: course_details. Apply CREATE files in numeric order.
-- One row of long text per course. `learning_objectives` is a JSON array of text, and `instructor_links`
-- a JSON array of { kind, url }. The service checks every stored URL; no video has a stored embed URL.
CREATE TABLE `course_details` (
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
