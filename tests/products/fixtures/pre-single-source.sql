-- products and product_glocal_listings as before the single-source upgrade: the canonical CREATE
-- files as at c77820a, with synthetic rows (no production data). Load after the canonical users
-- and communities tables.
SET NAMES utf8mb4;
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
  `community_id` int DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_products_user_id` (`user_id`),
  KEY `idx_products_category` (`category`),
  KEY `idx_products_type` (`type`),
  KEY `idx_products_isRecommend` (`isRecommend`),
  KEY `idx_products_created_at` (`created_at`),
  KEY `idx_products_community_id` (`community_id`),
  CONSTRAINT `products_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_products_community` FOREIGN KEY (`community_id`) REFERENCES `communities` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `product_glocal_listings` (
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

INSERT INTO `users` (`id`, `email`, `password`, `firstName`, `lastName`, `role`, `isActive`) VALUES
  (1, 'seller@example.test', 'x', 'Seller', 'Fixture', 'user', 1);

-- 1: listed ผักผลไม้ with Glocal herb; 2: unlisted เครื่องใช้; 3: unlisted อาหารแปรรูป;
-- 4: listed, every listing field filled.
INSERT INTO `products` (`id`, `title`, `description`, `price`, `category`, `type`, `stock_quantity`, `user_id`, `updated_at`) VALUES
  (1, 'ขิงทดสอบ', 'ขิงสด', 50.00, 'ผักผลไม้', 'market', 10, 1, '2026-01-01 00:00:01'),
  (2, 'ตะกร้าทดสอบ', NULL, 120.00, 'เครื่องใช้', 'market', 5, 1, '2026-01-01 00:00:02'),
  (3, 'น้ำพริกทดสอบ', 'น้ำพริกเผา', 35.00, 'อาหารแปรรูป', 'willing', 0, 1, '2026-01-01 00:00:03'),
  (4, 'กระเป๋าทดสอบ', 'กระเป๋าผ้า', 0.00, 'เครื่องใช้', 'market', 3, 1, '2026-01-01 00:00:04');

INSERT INTO `product_glocal_listings` (`product_id`, `is_published`, `is_pinned`, `title_en`, `description_en`, `glocal_category`, `unit`, `price_on_request`, `price_note_th`, `price_note_en`, `materials_th`, `materials_en`, `certifications`, `updated_at`) VALUES
  (1, 1, 0, 'Test Ginger', NULL, 'herb', NULL, 0, NULL, NULL, NULL, NULL, NULL, '2026-01-02 00:00:01'),
  (4, 1, 1, 'Test Tote Bag', 'A tote bag — dyed by ''hand''.', 'textile', 'piece (~200 g) ', 1, 'ติดต่อสอบถามราคา ''ส่งออก''', 'Contact us for export pricing', 'ผ้าฝ้าย ย้อมคราม\nสองชั้น', 'Cotton, indigo — two layers', '["Fixture Standard", "มาตรฐานทดสอบ"]', '2026-01-02 00:00:04');
