CREATE TABLE line_bot_messages (
  message_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  conversation_key VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sent_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (message_id),
  KEY idx_line_bot_messages_sent (sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
