CREATE TABLE assistant_conversations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_key VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role ENUM('user','assistant') NOT NULL,
  content VARCHAR(2000) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_assistant_conversations_key (conversation_key, created_at),
  KEY idx_assistant_conversations_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
