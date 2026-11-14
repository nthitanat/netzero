-- REVIEWED-SOURCE CANDIDATE; UNAPPLIED. Operator must confirm target host/port/schema,
-- private backup/restoration evidence, and disabled issuance before executing.
-- Preconditions: canonical users table exists, credential_generation and new auth tables are absent.
-- MySQL DDL commits independently. On partial failure keep issuance disabled and review forward recovery.
-- Postcondition: read-only auth readiness and backup/recovery acceptance pass before activation.
ALTER TABLE users ADD COLUMN credential_generation int unsigned NOT NULL DEFAULT 0;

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
