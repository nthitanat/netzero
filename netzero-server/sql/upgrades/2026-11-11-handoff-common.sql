-- Unapplied. Verify the selected target and reviewed backup/restore evidence.
CREATE TABLE `auth_admission` (
  `scope` VARBINARY(64) NOT NULL,
  `next_run_at` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`scope`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `auth_operations` (
  `id` VARBINARY(43) NOT NULL,
  `scope_digest` VARBINARY(64) NOT NULL,
  `browser_scope` VARBINARY(64) NOT NULL,
  `client_id` VARBINARY(64) NOT NULL,
  `kind` ENUM('attempt','password','exchange') NOT NULL,
  `input_revision` INT UNSIGNED NOT NULL DEFAULT 0,
  `input_digest` VARBINARY(64) NULL,
  `owner` VARBINARY(43) NULL,
  `fence` INT UNSIGNED NOT NULL DEFAULT 0,
  `lease_until` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `state` ENUM('waiting','processing','possibly_dispatched','completed','failed','uncertain','expired','cancelled') NOT NULL,
  `outcome` VARBINARY(43) NULL,
  `expires_at` BIGINT UNSIGNED NOT NULL,
  `cleanup_at` BIGINT UNSIGNED NOT NULL,
  `polled_at` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_auth_operation_work` (`kind`, `state`, `lease_until`, `client_id`),
  KEY `idx_auth_operation_attempts` (`kind`, `state`, `expires_at`, `client_id`, `browser_scope`),
  KEY `idx_auth_operation_cleanup` (`cleanup_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE identity_links (
  issuer VARBINARY(512) NOT NULL,
  subject VARBINARY(128) NOT NULL,
  user_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (issuer, subject),
  UNIQUE KEY uq_identity_link_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE handoff_attempts (
  id VARBINARY(43) NOT NULL,
  preparation_hash VARBINARY(64) NOT NULL,
  cookie_hash VARBINARY(64) NULL,
  browser_scope VARBINARY(43) NOT NULL,
  client_id VARBINARY(64) NOT NULL,
  purpose ENUM('netzero_local_session','netzero_asem_session') NOT NULL,
  redirect_uri VARBINARY(512) NOT NULL,
  client_attempt VARBINARY(43) NOT NULL,
  state VARBINARY(43) NOT NULL,
  nonce VARBINARY(43) NOT NULL,
  challenge VARBINARY(43) NOT NULL,
  mode ENUM('login','register','asem') NOT NULL,
  return_target ENUM('home','netzero-market') NOT NULL,
  operation_id VARBINARY(43) NOT NULL,
  input_revision INT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('prepared','started','completed') NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_handoff_preparation (preparation_hash),
  UNIQUE KEY uq_handoff_operation (operation_id),
  KEY idx_handoff_cookie (cookie_hash),
  KEY idx_handoff_attempt_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE handoff_grants (
  id VARBINARY(43) NOT NULL,
  code_hash VARBINARY(64) NOT NULL,
  code_cipher VARBINARY(256) NULL,
  attempt_id VARBINARY(43) NOT NULL,
  client_id VARBINARY(64) NOT NULL,
  purpose ENUM('netzero_local_session','netzero_asem_session') NOT NULL,
  user_id INT NOT NULL,
  credential_generation INT UNSIGNED NOT NULL,
  identity_digest VARBINARY(64) NOT NULL,
  authenticated_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  used_at BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_handoff_code (code_hash),
  UNIQUE KEY uq_handoff_grant_attempt (attempt_id),
  KEY idx_handoff_grant_expiry (expires_at),
  FOREIGN KEY (attempt_id) REFERENCES handoff_attempts (id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
