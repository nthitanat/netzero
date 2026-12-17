-- Fresh schema: community_timeline_items. Apply CREATE files in numeric order.
CREATE TABLE `community_timeline_items` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `period_label` varchar(40) NOT NULL,
  `title_th` varchar(255) NOT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `description_th` text,
  `description_en` text,
  `image_id` bigint unsigned DEFAULT NULL,
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_community_timeline_position` (`community_id`, `display_position`),
  CONSTRAINT `fk_community_timeline_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_timeline_image` FOREIGN KEY (`community_id`, `image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
