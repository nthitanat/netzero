-- Fresh schema: course_mini_contents. Apply CREATE files in numeric order.
-- The ordered public items of a mini course: a video or a reading. `outline_kind` is the constant 'mini',
-- and the foreign key (course_id, outline_kind) -> courses (id, outline_kind) refuses a full course as the parent.
-- `video_key` is the 11-character YouTube id; a video has no body and a reading has no video.
CREATE TABLE `course_mini_contents` (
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
