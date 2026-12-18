CREATE TABLE line_webhook_events (
  event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  received_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (event_id),
  KEY idx_line_webhook_events_received (received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
