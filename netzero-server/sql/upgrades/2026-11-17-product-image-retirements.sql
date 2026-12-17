-- Superseded by 2026-12-17-community-profiles.sql (image_retirements); do not apply to a database that already has image_retirements.
-- Add the retirement queue before enabling PRODUCT_IMAGE_RETIREMENT_ENABLED.
CREATE TABLE IF NOT EXISTS product_image_retirements (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  product_id int NOT NULL,
  relative_path varchar(512) NOT NULL,
  delete_after datetime NOT NULL,
  needs_review boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (id),
  KEY idx_product_image_retirement_due (needs_review, delete_after, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
