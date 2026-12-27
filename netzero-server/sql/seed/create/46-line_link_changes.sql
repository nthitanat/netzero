CREATE TABLE line_link_changes (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_user_id INT NULL,
  to_user_id INT NOT NULL,
  moved_reservation_ids JSON NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  undone_at BIGINT UNSIGNED NULL,
  copied_contact_fields JSON NULL,
  PRIMARY KEY (id),
  KEY idx_line_link_changes_line_user (line_user_id, created_at),
  KEY idx_line_link_changes_expires (expires_at),
  CONSTRAINT fk_line_link_changes_from FOREIGN KEY (from_user_id) REFERENCES users (id),
  CONSTRAINT fk_line_link_changes_to FOREIGN KEY (to_user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
