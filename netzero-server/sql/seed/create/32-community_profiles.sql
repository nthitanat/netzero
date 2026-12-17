-- Fresh schema: community_profiles. Apply CREATE files in numeric order.
-- One page of content per community; `version` is the optimistic-concurrency token for edits.
CREATE TABLE `community_profiles` (
  `community_id` int NOT NULL,
  `tagline_th` varchar(255) DEFAULT NULL,
  `tagline_en` varchar(255) DEFAULT NULL,
  `story_th` text,
  `story_en` text,
  `story_details_th` text,
  `story_details_en` text,
  `schedule_th` varchar(255) DEFAULT NULL,
  `schedule_en` varchar(255) DEFAULT NULL,
  `established_year` smallint unsigned DEFAULT NULL,
  `registration_open` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_status` enum('draft','published') NOT NULL DEFAULT 'draft',
  `published_at` timestamp NULL DEFAULT NULL,
  `published_by` int DEFAULT NULL,
  `is_featured` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_order` int NOT NULL DEFAULT '0',
  `version` int unsigned NOT NULL DEFAULT '1',
  `updated_by` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`community_id`),
  KEY `idx_community_profiles_glocal` (`glocal_status`, `glocal_order`),
  CONSTRAINT `fk_community_profiles_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_profiles_published_by` FOREIGN KEY (`published_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_profiles_updated_by` FOREIGN KEY (`updated_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
