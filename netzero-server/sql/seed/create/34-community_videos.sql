-- Fresh schema: community_videos. Apply CREATE files in numeric order.
-- `video_key` is the 11-character YouTube id; the service builds every URL from it.
CREATE TABLE `community_videos` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `provider` enum('youtube') NOT NULL DEFAULT 'youtube',
  `video_key` varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `title_th` varchar(255) NOT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `thumbnail_image_id` bigint unsigned DEFAULT NULL,
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_videos_key` (`community_id`, `provider`, `video_key`),
  KEY `idx_community_videos_position` (`community_id`, `display_position`),
  CONSTRAINT `fk_community_videos_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_videos_thumbnail` FOREIGN KEY (`community_id`, `thumbnail_image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_community_videos_key` CHECK (REGEXP_LIKE(`video_key`, '^[A-Za-z0-9_-]{11}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
