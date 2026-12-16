-- Communities, community members and Glocal listings (2026-12-16).
-- Design: docs/server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md
-- Rollout step 1. Take and verify a database backup first. Apply this file before the
-- NetZero API code that reads these tables starts: its startup readiness check requires them.
-- Schema only; community presets come from seed/insert/00-communities.sql in a reviewed step.
-- The definitions below match the canonical CREATE files 00, 29 and 30.

CREATE TABLE IF NOT EXISTS `communities` (
  `id` int NOT NULL AUTO_INCREMENT,
  `slug` varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `name_th` varchar(255) NOT NULL,
  `name_en` varchar(255) NOT NULL,
  `type` enum('community','group') NOT NULL DEFAULT 'community',
  `region` enum('north','northeast','central','east','west','south','national') DEFAULT NULL,
  `province` varchar(100) DEFAULT NULL,
  `status` enum('active','archived') NOT NULL DEFAULT 'active',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_communities_slug` (`slug`),
  KEY `idx_communities_status` (`status`),
  CONSTRAINT `chk_communities_slug` CHECK (
    REGEXP_LIKE(`slug`, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c')
    AND NOT REGEXP_LIKE(`slug`, '^[0-9]+$')
    AND `slug` <> 'my'
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE `products`
  ADD COLUMN `community_id` int DEFAULT NULL,
  ADD KEY `idx_products_community_id` (`community_id`),
  ADD CONSTRAINT `fk_products_community` FOREIGN KEY (`community_id`) REFERENCES `communities` (`id`) ON DELETE RESTRICT;

ALTER TABLE `events`
  ADD COLUMN `community_id` int DEFAULT NULL,
  ADD KEY `idx_events_community_id` (`community_id`),
  ADD CONSTRAINT `fk_events_community` FOREIGN KEY (`community_id`) REFERENCES `communities` (`id`) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS `community_members` (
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

CREATE TABLE IF NOT EXISTS `product_glocal_listings` (
  `product_id` int NOT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT '0',
  `is_pinned` tinyint(1) NOT NULL DEFAULT '0',
  `title_en` varchar(255) DEFAULT NULL,
  `description_en` text,
  `glocal_category` varchar(50) NOT NULL,
  `unit` varchar(100) DEFAULT NULL,
  `price_on_request` tinyint(1) NOT NULL DEFAULT '0',
  `price_note_th` varchar(255) DEFAULT NULL,
  `price_note_en` varchar(255) DEFAULT NULL,
  `materials_th` text,
  `materials_en` text,
  `certifications` json DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`product_id`),
  KEY `idx_product_glocal_listings_published` (`is_published`, `is_pinned`),
  CONSTRAINT `fk_product_glocal_listings_product` FOREIGN KEY (`product_id`)
    REFERENCES `products` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
