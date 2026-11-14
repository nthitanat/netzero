-- Local authentication storage. Never applied by application startup.
CREATE TABLE auth_sessions (
  id char(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id int NOT NULL,
  client_id varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  credential_generation int unsigned NOT NULL,
  created_at bigint unsigned NOT NULL,
  idle_expires_at bigint unsigned NOT NULL,
  absolute_expires_at bigint unsigned NOT NULL,
  revoked_at bigint unsigned DEFAULT NULL,
  generation_exception_hash char(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_auth_sessions_user (user_id),
  KEY idx_auth_sessions_cleanup (idle_expires_at),
  CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
