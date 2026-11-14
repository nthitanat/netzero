-- Unapplied. Verify the selected target and reviewed backup/restore evidence.
CREATE TABLE auth_clients (
  client_id VARBINARY(64) NOT NULL,
  secret_hash VARBINARY(64) NOT NULL,
  redirect_uri VARBINARY(512) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
