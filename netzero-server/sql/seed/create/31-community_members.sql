-- Fresh schema: community_members. Apply CREATE files in numeric order.
-- A row is an account member (user_id set) or a profile-only person shown on the community page
-- (user_id NULL, named). Its photo is a person image of the same community.
CREATE TABLE `community_members` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `user_id` int DEFAULT NULL,
  `role` enum('head','member') NOT NULL DEFAULT 'member',
  `is_leader` tinyint(1) NOT NULL DEFAULT '0',
  `show_on_glocal` tinyint(1) NOT NULL DEFAULT '0',
  `glocal_consent_by` int DEFAULT NULL,
  `glocal_consent_at` timestamp NULL DEFAULT NULL,
  `display_name_th` varchar(255) DEFAULT NULL,
  `display_name_en` varchar(255) DEFAULT NULL,
  `title_th` varchar(255) DEFAULT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `occupation_th` varchar(255) DEFAULT NULL,
  `occupation_en` varchar(255) DEFAULT NULL,
  `expertise` json DEFAULT NULL,
  `cu_alumni` tinyint(1) DEFAULT NULL,
  `cu_details` json DEFAULT NULL,
  `photo_image_id` bigint unsigned DEFAULT NULL,
  `display_order` int NOT NULL DEFAULT '0',
  `added_by` int DEFAULT NULL,
  `linked_by` int DEFAULT NULL,
  `linked_at` timestamp NULL DEFAULT NULL,
  `joined_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_community_members_user` (`community_id`, `user_id`),
  UNIQUE KEY `uq_community_members_community_id` (`community_id`, `id`),
  KEY `idx_community_members_user` (`user_id`),
  KEY `idx_community_members_role` (`community_id`, `role`),
  KEY `idx_community_members_glocal` (`community_id`, `show_on_glocal`, `display_order`),
  CONSTRAINT `fk_community_members_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE RESTRICT,
  -- RESTRICT, not CASCADE: MySQL refuses a CHECK on a column whose foreign key has a referential
  -- action. Accounts are deactivated, never deleted.
  CONSTRAINT `fk_community_members_user` FOREIGN KEY (`user_id`)
    REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_community_members_consent_by` FOREIGN KEY (`glocal_consent_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_members_added_by` FOREIGN KEY (`added_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_members_linked_by` FOREIGN KEY (`linked_by`)
    REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_community_members_photo` FOREIGN KEY (`community_id`, `photo_image_id`)
    REFERENCES `community_images` (`community_id`, `id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_community_members_head_account` CHECK (`role` <> 'head' OR `user_id` IS NOT NULL),
  CONSTRAINT `chk_community_members_identity` CHECK (
    `user_id` IS NOT NULL OR COALESCE(`display_name_th`, `display_name_en`) IS NOT NULL
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
