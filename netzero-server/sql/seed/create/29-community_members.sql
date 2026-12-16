-- Fresh schema: community_members. Apply CREATE files in numeric order.
CREATE TABLE `community_members` (
  `community_id` int NOT NULL,
  `user_id` int NOT NULL,
  `role` enum('head','member') NOT NULL DEFAULT 'member',
  `show_on_glocal` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_consent_by` int DEFAULT NULL,
  `glocal_consent_at` timestamp NULL DEFAULT NULL,
  `display_name_th` varchar(255) DEFAULT NULL,
  `display_name_en` varchar(255) DEFAULT NULL,
  `title_th` varchar(255) DEFAULT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `expertise` json DEFAULT NULL,
  `photo_url` varchar(500) DEFAULT NULL,
  `display_order` int NOT NULL DEFAULT '0',
  `added_by` int DEFAULT NULL,
  `joined_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`community_id`, `user_id`),
  KEY `idx_community_members_user` (`user_id`),
  KEY `idx_community_members_role` (`community_id`, `role`),
  CONSTRAINT `fk_community_members_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_community_members_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_community_members_consent_by` FOREIGN KEY (`glocal_consent_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_members_added_by` FOREIGN KEY (`added_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
