CREATE TABLE line_order_tickets (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id INT NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  used_at BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY idx_line_order_tickets_expires (expires_at),
  CONSTRAINT fk_line_order_tickets_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
