-- Fresh schema: communities. Apply CREATE files in numeric order.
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
  CONSTRAINT `chk_communities_slug` CHECK (
    REGEXP_LIKE(`slug`, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c')
    AND NOT REGEXP_LIKE(`slug`, '^[0-9]+$')
    AND `slug` <> 'my'
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
