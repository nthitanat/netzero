-- Unapplied. Verify the selected target and reviewed backup/restore evidence.
CREATE TABLE sso_attempts (
  id VARBINARY(43) NOT NULL,
  state_hash VARBINARY(64) NOT NULL,
  nonce VARBINARY(43) NOT NULL,
  provider_code_digest VARBINARY(64) NULL,
  provider_grant_id VARBINARY(43) NULL,
  verifier_cipher VARBINARY(256) NULL,
  operation_id VARBINARY(43) NOT NULL,
  provider_operation_id VARBINARY(43) NOT NULL,
  input_revision INT UNSIGNED NOT NULL DEFAULT 1,
  profile JSON NULL,
  status ENUM('awaiting_provider','onboarding','completed') NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sso_state (state_hash),
  UNIQUE KEY uq_sso_onboarding_operation (operation_id),
  UNIQUE KEY uq_sso_provider_operation (provider_operation_id),
  KEY idx_sso_attempt_expiry (expires_at),
  FOREIGN KEY (id) REFERENCES handoff_attempts (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE asem_provider_health (
  provider VARBINARY(64) NOT NULL,
  failures JSON NOT NULL,
  open_until BIGINT UNSIGNED NOT NULL DEFAULT 0,
  probe_until BIGINT UNSIGNED NOT NULL DEFAULT 0,
  probe VARBINARY(43) NULL,
  epoch INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
