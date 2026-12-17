-- Fresh schema: image_retirements. Records of image files waiting for delayed removal. They survive
-- the deletion of their product or community, so they carry no foreign key: resource_id is the id of
-- the owner as it was when the file was retired. The reference check before removal looks in the
-- resource's image table (product_images or community_images).
CREATE TABLE image_retirements (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  resource enum('product','community') NOT NULL,
  resource_id int NOT NULL,
  relative_path varchar(1024) NOT NULL,
  delete_after datetime NOT NULL,
  needs_review boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (id),
  KEY idx_image_retirements_due (needs_review, delete_after, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
