-- Fresh schema: community_links. Apply CREATE files in numeric order.
-- `kind` is checked by the validator, not an enum, so a new kind needs no schema change.
CREATE TABLE `community_links` (
  `id` int NOT NULL AUTO_INCREMENT,
  `community_id` int NOT NULL,
  `kind` varchar(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `value` varchar(500) NOT NULL,
  `label_th` varchar(100) DEFAULT NULL,
  `label_en` varchar(100) DEFAULT NULL,
  `is_public` tinyint(1) NOT NULL DEFAULT '1',
  `display_position` int unsigned NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_community_links_public` (`community_id`, `is_public`, `display_position`),
  CONSTRAINT `fk_community_links_community` FOREIGN KEY (`community_id`)
    REFERENCES `communities` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
