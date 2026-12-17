-- Development membership: the development community-head account as head of hmong-nan-khun-sathan.
-- Glocal's 8 member profiles come from the one-time community import, not from this file.
SET NAMES utf8mb4;
INSERT IGNORE INTO `community_members` (`community_id`, `user_id`, `role`, `show_on_glocal`, `display_order`, `added_by`) VALUES
  ((SELECT id FROM communities WHERE slug = 'hmong-nan-khun-sathan'), 1003, 'head', 0, 0, 1001);
