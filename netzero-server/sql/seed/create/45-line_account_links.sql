CREATE TABLE line_account_links (
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id INT NOT NULL,
  is_line_only TINYINT(1) NOT NULL,
  credential_generation INT UNSIGNED NOT NULL,
  linked_at BIGINT UNSIGNED NOT NULL,
  display_name VARCHAR(100) NULL,
  contact_line_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (line_user_id),
  UNIQUE KEY uq_line_account_links_user (user_id),
  CONSTRAINT fk_line_account_links_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
