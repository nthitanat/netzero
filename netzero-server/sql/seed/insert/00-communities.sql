-- Community presets: Glocal's 9 communities from glocal-project/src/lib/catalog/data/communities.json (2026-12-16).
-- IDs are stable. The 5 communities Glocal references without an entry are added once their names are supplied.
SET NAMES utf8mb4;
INSERT INTO `communities` (`id`, `slug`, `name_th`, `name_en`, `type`, `region`, `province`, `status`) VALUES
  (1, 'chula-glocalized-market-community', 'ศูนย์กลางความรู้ตลาดท้องถิ่นโลก', 'Chula-Glocalized Market Community', 'group', 'central', 'Bangkok', 'active'),
  (2, 'dot-dot-cafe-community', 'DOT DOT Cafe & Community', 'DOT DOT Cafe & Community', 'group', 'central', 'Bangkok', 'active'),
  (3, 'toga-thai-trade-innovation', 'สมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA)', 'TOGA — Thai Trade & Innovation to Global Association', 'group', 'central', 'Bangkok', 'active'),
  (4, 'hmong-nan-khun-sathan', 'ชุมชนชาวม้งน่าน บ้านขุนสถาน', 'Hmong Community of Nan, Ban Khun Sathan', 'community', 'north', 'Nan', 'active'),
  (5, 'healthy-life-happy-life-sa-kaeo', 'กลุ่มวิสาหกิจชุมชนสุขภาพดี ชีวีมีสุข', 'Healthy Life Happy Life Community Enterprise', 'group', 'east', 'Sa Kaeo', 'active'),
  (6, 'akaliko-organic-garden-ubon-ratchathani', 'สวนอะกาลิโก อุบลราชธานี', 'Akaliko Organic Garden, Ubon Ratchathani', 'group', 'northeast', 'Ubon Ratchathani', 'active'),
  (7, 'luna-wawe-chiang-rai', 'LUNA WAWE เชียงราย', 'LUNA WAWE, Chiang Rai', 'group', 'north', 'Chiang Rai', 'active'),
  (8, 'garditchen-chom-bueng-selection', 'GARDITCHEN กิจการเพื่อสังคมจอมบึงซีเล็คชั่น', 'GARDITCHEN, Chom Bueng Selection Social Enterprise', 'group', 'west', 'Ratchaburi', 'active'),
  (9, 'rao-kon-thai-foundation-network', 'กลุ่มมูลนิธิเราคนไทย', 'Rao Kon Thai Foundation Network', 'group', 'national', 'Thailand', 'active');
