-- LINE product assistant: six new tables and one widened column (2026-12-18).
-- Design: docs/server/implementation-plans/2026-12-17-line-and-web-product-assistant-design.md
-- Rollout: take and verify a database backup first. The tables refer to users and products, which already
-- exist. Apply this file before the NetZero API code that reads these tables starts; an API released before
-- this file stays healthy, because it does not read them. The feature stays off until LINE_ASSISTANT_ENABLED
-- is set.
-- Besides creating tables, this file widens one existing column: handoff_attempts.return_target gains the value
-- 'liff-link' (the ASEM sign-in return into LIFF), added at the end of the list, so MySQL changes only the
-- column definition and rewrites no row. It changes no other existing table, row or column, and it inserts no row.
-- The definitions below match canonical CREATE files 24 and 45 to 50. Safe to apply twice.
-- Ordinary ASEM sign-in is unaffected if the NetZero API code ships before this file: only a start with
-- returnTarget 'liff-link' fails until the column is widened.

-- Preflight: print the rows of the parent tables the new tables refer to.
SELECT COUNT(*) AS users_rows FROM users;
SELECT COUNT(*) AS products_rows FROM products;

-- One row per LINE user: the NetZero account that LINE user signs in as. `is_line_only` marks an automatic
-- buyer-only account. Times are epoch seconds.
CREATE TABLE IF NOT EXISTS line_account_links (
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id INT NOT NULL,
  is_line_only TINYINT(1) NOT NULL,
  credential_generation INT UNSIGNED NOT NULL,
  linked_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (line_user_id),
  UNIQUE KEY uq_line_account_links_user (user_id),
  CONSTRAINT fk_line_account_links_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per connect or move, for the undo offer. `id` is the SHA-256 hex of the undo id.
CREATE TABLE IF NOT EXISTS line_link_changes (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_user_id INT NULL,
  to_user_id INT NOT NULL,
  moved_reservation_ids JSON NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  undone_at BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY idx_line_link_changes_line_user (line_user_id, created_at),
  KEY idx_line_link_changes_expires (expires_at),
  CONSTRAINT fk_line_link_changes_from FOREIGN KEY (from_user_id) REFERENCES users (id),
  CONSTRAINT fk_line_link_changes_to FOREIGN KEY (to_user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Order tickets: single use, `id` is the SHA-256 hex of the ticket id.
CREATE TABLE IF NOT EXISTS line_order_tickets (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_user_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id INT NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  used_at BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY idx_line_order_tickets_expires (expires_at),
  CONSTRAINT fk_line_order_tickets_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Webhook event ids already handled, to drop duplicates. Kept one day.
CREATE TABLE IF NOT EXISTS line_webhook_events (
  event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  received_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (event_id),
  KEY idx_line_webhook_events_received (received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Ids of messages the bot sent, to recognise replies to them. Kept one day.
CREATE TABLE IF NOT EXISTS line_bot_messages (
  message_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  conversation_key VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sent_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (message_id),
  KEY idx_line_bot_messages_sent (sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Conversation turns for the assistant. Kept seven days.
CREATE TABLE IF NOT EXISTS assistant_conversations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_key VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role ENUM('user','assistant') NOT NULL,
  content VARCHAR(2000) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_assistant_conversations_key (conversation_key, created_at),
  KEY idx_assistant_conversations_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The ASEM sign-in return into LIFF is stored as its own return target. Same attributes as canonical file 24;
-- applying it again changes nothing.
ALTER TABLE handoff_attempts MODIFY COLUMN return_target ENUM('home','netzero-market','liff-link') NOT NULL;
