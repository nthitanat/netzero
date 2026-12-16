-- Fresh schema: product_glocal_listings. Apply CREATE files in numeric order.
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
