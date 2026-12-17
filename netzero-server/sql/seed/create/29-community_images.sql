-- Fresh schema: community_images. Apply CREATE files in numeric order.
-- Every image reference from another community table is a (community_id, id) foreign key to this table,
-- so the database refuses a picture from another community.
CREATE TABLE `community_images` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `role` enum('cover','gallery','timeline','person','video_thumbnail') NOT NULL,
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
  `fixed_role` varchar(20) GENERATED ALWAYS AS ((case when (`role` = 'cover') then `role` end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_images_fixed_role` (`community_id`, `fixed_role`),
  UNIQUE KEY `uq_community_images_community_id` (`community_id`, `id`),
  KEY `idx_community_images_role` (`community_id`, `role`, `display_position`),
  CONSTRAINT `fk_community_images_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_images_uploaded_by` FOREIGN KEY (`uploaded_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_community_images_position` CHECK ((`role` = 'gallery') = (`display_position` IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
