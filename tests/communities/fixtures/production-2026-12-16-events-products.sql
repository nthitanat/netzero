-- Schema only. The CREATE TABLE statements of `events` and `products`, copied verbatim from the
-- production mysqldump (MySQL 8.4.5) taken on 2026-12-16 at 16:30 Asia/Bangkok, before that day's
-- upgrades (2026-12-16 merge record). The AUTO_INCREMENT counters are left out. No rows.
-- The events drift test applies the upgrades production received after this backup
-- (2026-11-17-event-management.sql and 2026-12-16-communities.sql) on top of these tables.
CREATE TABLE `events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `title` varchar(255) NOT NULL,
  `description` text,
  `event_date` date NOT NULL,
  `location` varchar(255) DEFAULT NULL,
  `category` varchar(100) DEFAULT NULL,
  `organizer` varchar(255) DEFAULT NULL,
  `contact_email` varchar(255) DEFAULT NULL,
  `contact_phone` varchar(50) DEFAULT NULL,
  `max_participants` int DEFAULT NULL,
  `current_participants` int DEFAULT '0',
  `registration_deadline` date DEFAULT NULL,
  `status` enum('active','inactive','cancelled') DEFAULT 'active',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  `isRecommended` tinyint(1) DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_events_event_date` (`event_date`),
  KEY `idx_events_category` (`category`),
  KEY `idx_events_status` (`status`),
  KEY `idx_events_isRecommended` (`isRecommended`),
  KEY `idx_events_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;

CREATE TABLE `products` (
  `id` int NOT NULL AUTO_INCREMENT,
  `project_id` int DEFAULT NULL,
  `title` varchar(255) NOT NULL,
  `description` text,
  `price` decimal(10,2) NOT NULL,
  `category` varchar(100) NOT NULL,
  `type` enum('market','willing','barter') NOT NULL,
  `address` text,
  `coordinate` varchar(255) DEFAULT NULL COMMENT 'Stored as comma-separated lat,lng values',
  `stock_quantity` int DEFAULT '0',
  `isRecommend` tinyint(1) DEFAULT '0',
  `user_id` int NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `unassigned_stock_quantity` int DEFAULT '0' COMMENT 'Stock available for assignment to events',
  `next_gallery_image_number` int unsigned NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_products_user_id` (`user_id`),
  KEY `idx_products_category` (`category`),
  KEY `idx_products_type` (`type`),
  KEY `idx_products_isRecommend` (`isRecommend`),
  KEY `idx_products_created_at` (`created_at`),
  CONSTRAINT `products_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;

