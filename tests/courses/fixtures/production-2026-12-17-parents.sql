-- Production parent tables for the courses upgrade test: schema only (no rows, no data).
-- Source: the CREATE TABLE statements of `users` and `communities` in the production backup taken
-- 2026-12-17 15:55 (before the community profiles release), copied verbatim.
CREATE TABLE `communities` (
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
  CONSTRAINT `chk_communities_slug` CHECK ((regexp_like(`slug`,_utf8mb4'^[a-z0-9]+(-[a-z0-9]+)*$',_utf8mb4'c') and (not(regexp_like(`slug`,_utf8mb4'^[0-9]+$'))) and (`slug` <> _utf8mb4'my')))
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `email` varchar(255) NOT NULL,
  `password` varchar(255) NOT NULL,
  `firstName` varchar(100) NOT NULL,
  `lastName` varchar(100) NOT NULL,
  `role` enum('user','admin','seller','community_head') NOT NULL DEFAULT 'user',
  `profileImage` varchar(500) DEFAULT NULL,
  `phoneNumber` varchar(20) DEFAULT NULL,
  `address` text,
  `isActive` tinyint(1) DEFAULT '1',
  `emailVerified` tinyint(1) DEFAULT '0',
  `lastLogin` timestamp NULL DEFAULT NULL,
  `createdAt` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `credential_generation` int unsigned NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  KEY `idx_email` (`email`),
  KEY `idx_role` (`role`),
  KEY `idx_active` (`isActive`),
  KEY `idx_users_email` (`email`),
  KEY `idx_users_role` (`role`),
  KEY `idx_users_isActive` (`isActive`),
  KEY `idx_users_createdAt` (`createdAt`)
) ENGINE=InnoDB AUTO_INCREMENT=59 DEFAULT CHARSET=utf8mb3;
