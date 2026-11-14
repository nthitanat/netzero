-- SHA-256 digests only; consumed rows remain replay evidence through their expiry.
CREATE TABLE refresh_tokens (
  token_hash char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  jti char(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id char(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  credential_generation int unsigned NOT NULL,
  issued_at bigint unsigned NOT NULL,
  expires_at bigint unsigned NOT NULL,
  consumed_at bigint unsigned DEFAULT NULL,
  successor_hash char(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (token_hash),
  UNIQUE KEY uq_refresh_jti (jti),
  KEY idx_refresh_session (session_id),
  KEY idx_refresh_cleanup (expires_at),
  CONSTRAINT fk_refresh_session FOREIGN KEY (session_id) REFERENCES auth_sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
