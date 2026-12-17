-- Fresh schema: course_lesson_contents. Apply CREATE files in numeric order.
-- Playable or readable content of a lesson. No row exists yet (created empty in phase 1).
-- `video_key` is the 11-character YouTube id; a video has no body and a reading has no video.
CREATE TABLE `course_lesson_contents` (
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
