-- Glocal catalog data for the production database (2026-12-16).
-- Design: docs/server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md, sections 10 and 11.
-- Apply after 2026-12-16-communities.sql, and only with a verified backup. Additive: it inserts rows and fills
-- community_id on nine products that have none. It removes and overwrites nothing else.
-- User decisions (2026-12-16):
--   * The 9 Glocal products production already has (12, 14-19, 31, 32) get a published Glocal listing and their
--     community. Their NetZero price, stock and Thai text stay as they are; Glocal shows NetZero's values.
--   * ManeeManao is the only new product, owned by admin account 11 like the other Glocal products. Stock 0,
--     price 0 and "price on request" on Glocal, because Glocal gives no price.
--   * Glocal's two event items become NetZero events. Both ran in December 2025, so they are finished: status
--     'inactive', production's word for it (its events.status enum predates the canonical 'completed'). They
--     have no organizer account, so admins manage them.
--   * The 5 communities without a Glocal entry are named from Glocal's product text (canonical presets 10-14).
--   * No community members yet: heads or admins add them, with consent, after the NetZero release.
-- Image files are copied separately to UPLOAD_DIR (/srv/netzero) at the relative paths written here.
-- The last SELECT prints the new product and event IDs; the paths below use them.
SET NAMES utf8mb4;
START TRANSACTION;

-- Preflight: each check raises "Subquery returns more than 1 row" and stops the file when it fails.
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS communities_empty FROM communities;
SELECT IF(COUNT(*) = 9, 1, (SELECT 1 UNION SELECT 2)) AS nine_products_match FROM products
  WHERE community_id IS NULL AND ((id = 12 AND title = 'ยอดฟักทอง บ้านขุนสถาน') OR (id = 14 AND title = 'คะน้าใบหยิก บ้านปางแก') OR (id = 15 AND title = 'ผักกาด บ้านปางแก') OR (id = 16 AND title = 'ฟักทองเขียว บ้านปางแก') OR (id = 17 AND title = 'ลูกพลับ แปลงพ่อทวีชัย') OR (id = 18 AND title = 'ขิง แปลงพ่อทวีชัย') OR (id = 19 AND title = 'แตงม้ง แปลงพ่อบุญช่วย') OR (id = 32 AND title = 'กระเป๋าผ้าใบเล็ก ผ้ามัดย้อมธรรมชาติ') OR (id = 31 AND title = 'กระเป๋าผ้าใบใหญ่ ผ้ามัดย้อมธรรมชาติ'));
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS no_listings_yet FROM product_glocal_listings;
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS events_not_added_yet FROM events
  WHERE title IN ('Thailand Exclusive Business Matching 2025 — ซาอุดีอาระเบีย & บาห์เรน', 'Thailand International Mega Fair 2025 Riyadh — บูธแสดงสินค้า');
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS maneemanao_not_added_yet FROM products WHERE title = 'ManeeManao น้ำมะนาวคั้นสดแช่แข็ง';
SELECT IF(COUNT(*) = 1, 1, (SELECT 1 UNION SELECT 2)) AS owner_is_admin FROM users WHERE id = 11 AND role = 'admin';

-- Communities: the canonical presets 1-14 (seed/insert/00-communities.sql).
INSERT INTO `communities` (`id`, `slug`, `name_th`, `name_en`, `type`, `region`, `province`, `status`) VALUES
  (1, 'chula-glocalized-market-community', 'ศูนย์กลางความรู้ตลาดท้องถิ่นโลก', 'Chula-Glocalized Market Community', 'group', 'central', 'Bangkok', 'active'),
  (2, 'dot-dot-cafe-community', 'DOT DOT Cafe & Community', 'DOT DOT Cafe & Community', 'group', 'central', 'Bangkok', 'active'),
  (3, 'toga-thai-trade-innovation', 'สมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA)', 'TOGA — Thai Trade & Innovation to Global Association', 'group', 'central', 'Bangkok', 'active'),
  (4, 'hmong-nan-khun-sathan', 'ชุมชนชาวม้งน่าน บ้านขุนสถาน', 'Hmong Community of Nan, Ban Khun Sathan', 'community', 'north', 'Nan', 'active'),
  (5, 'healthy-life-happy-life-sa-kaeo', 'กลุ่มวิสาหกิจชุมชนสุขภาพดี ชีวีมีสุข', 'Healthy Life Happy Life Community Enterprise', 'group', 'east', 'Sa Kaeo', 'active'),
  (6, 'akaliko-organic-garden-ubon-ratchathani', 'สวนอะกาลิโก อุบลราชธานี', 'Akaliko Organic Garden, Ubon Ratchathani', 'group', 'northeast', 'Ubon Ratchathani', 'active'),
  (7, 'luna-wawe-chiang-rai', 'LUNA WAWE เชียงราย', 'LUNA WAWE, Chiang Rai', 'group', 'north', 'Chiang Rai', 'active'),
  (8, 'garditchen-chom-bueng-selection', 'GARDITCHEN กิจการเพื่อสังคมจอมบึงซีเล็คชั่น', 'GARDITCHEN, Chom Bueng Selection Social Enterprise', 'group', 'west', 'Ratchaburi', 'active'),
  (9, 'rao-kon-thai-foundation-network', 'กลุ่มมูลนิธิเราคนไทย', 'Rao Kon Thai Foundation Network', 'group', 'national', 'Thailand', 'active'),
  (10, 'index-creative-village', 'Index Creative Village', 'Index Creative Village', 'group', NULL, NULL, 'active'),
  (11, 'chiangmai-bioveggie', 'บริษัท Chiangmai Bioveggie', 'Chiangmai Bioveggie Co., Ltd.', 'group', 'north', 'Chiang Mai', 'active'),
  (12, 'hmong-nan-pang-kae', 'ชุมชนชาวม้งน่าน บ้านปางแก', 'Hmong Community of Nan, Ban Pang Kae', 'community', 'north', 'Nan', 'active'),
  (13, 'mani-phruk-thung-chang', 'บ้านมณีพฤกษ์ ทุ่งช้าง', 'Ban Mani Phruk, Thung Chang', 'community', 'north', 'Nan', 'active'),
  (14, 'mahachai-witthayakom-school', 'โรงเรียนมหาชัยวิทยาคม', 'Mahachai Witthayakom School', 'group', NULL, NULL, 'active');

-- Assign the nine existing products to their Glocal community.
UPDATE products SET community_id = (SELECT id FROM communities WHERE slug = 'hmong-nan-khun-sathan')
  WHERE id IN (12, 19) AND community_id IS NULL;
UPDATE products SET community_id = (SELECT id FROM communities WHERE slug = 'hmong-nan-pang-kae')
  WHERE id IN (14, 15, 16) AND community_id IS NULL;
UPDATE products SET community_id = (SELECT id FROM communities WHERE slug = 'mani-phruk-thung-chang')
  WHERE id IN (17, 18) AND community_id IS NULL;
UPDATE products SET community_id = (SELECT id FROM communities WHERE slug = 'mahachai-witthayakom-school')
  WHERE id IN (31, 32) AND community_id IS NULL;

-- Published Glocal listings for the nine existing products (English text and Glocal details from products.json).
INSERT INTO `product_glocal_listings` (`product_id`, `is_published`, `is_pinned`, `title_en`, `description_en`, `glocal_category`, `unit`, `price_on_request`, `price_note_th`, `price_note_en`, `materials_th`, `materials_en`, `certifications`) VALUES
  (12, 1, 0, 'Pumpkin Shoots, Ban Khun Sathan', 'Fresh pumpkin shoots from Father Anek''s plot at Ban Khun Sathan, Santha Sub-district, Na Noi, Nan. Popular in stir-fries and Thai curries. Grown at highland elevation where cool air keeps shoots tender and flavourful.', 'vegetable', '100g bundle', 0, NULL, NULL, 'ผักสดปลูกบนพื้นที่สูง ไม่ใช้สารเคมีสังเคราะห์', 'Fresh highland-grown shoots, no synthetic chemicals', '["โครงการหลวงขุนสถาน"]'),
  (14, 1, 0, 'Curly Kale, Ban Pang Kae', 'Fresh curly kale from Father Dusit''s plot at Ban Pang Kae, Thung Chang Sub-district, Thung Chang, Nan. Grown under 100% organic system certified by Organic Thailand. Tender curly leaves with mild flavour, ideal for stir-frying, blanching, or salads.', 'vegetable', '150g bunch', 0, NULL, NULL, 'เกษตรอินทรีย์ 100% ไม่ใช้ยาฆ่าแมลง ไม่ใช้ปุ๋ยเคมี', '100% certified organic, no pesticides, no synthetic fertilisers', '["Organic Thailand"]'),
  (15, 1, 0, 'Mustard Greens, Ban Pang Kae', 'Fresh mustard greens from Father Dusit''s plot at Ban Pang Kae, Thung Chang, Nan. Grown organically above 1,300 m elevation. Cool air produces sweet, tender leaves perfect for sour curry, stir-fries, or traditional pickled mustard.', 'vegetable', '200g bunch', 0, NULL, NULL, 'เกษตรอินทรีย์ 100% ไม่ใช้ยาฆ่าแมลง ไม่ใช้ปุ๋ยเคมี', '100% certified organic, no pesticides, no synthetic fertilisers', '["Organic Thailand"]'),
  (16, 1, 0, 'Green Pumpkin, Ban Pang Kae', 'Fresh green pumpkin from Father Dusit''s organic plot at Ban Pang Kae, Thung Chang, Nan. Firm flesh with natural sweetness. Excellent for pumpkin curry, steaming, frying, or dessert preparation.', 'vegetable', 'per kg', 0, NULL, NULL, 'เกษตรอินทรีย์ 100% ไม่ใช้ยาฆ่าแมลง ไม่ใช้ปุ๋ยเคมี', '100% certified organic, no pesticides, no synthetic fertilisers', '["Organic Thailand"]'),
  (17, 1, 0, 'Persimmon, Father Thaweechai''s Plot', 'Fresh persimmons from Father Thaweechai''s plot at Ban Mani Phruk, Ngop Sub-district, Thung Chang, Nan. Grown in cool highland conditions that produce firm, sweet-fragrant fruit. Harvested late in the year; a premium and sought-after highland product.', 'fruit', '500g pack', 0, NULL, NULL, 'ผลไม้สดปลูกบนพื้นที่สูง ลดการใช้สารเคมี', 'Fresh highland fruit, reduced chemical inputs', '[]'),
  (18, 1, 0, 'Ginger, Father Thaweechai''s Plot', 'Fresh ginger from Father Thaweechai''s plot at Ban Mani Phruk, Ngop Sub-district, Thung Chang, Nan. Grown in rich mountain soil producing thick rhizomes with intense, pungent aroma. Ideal for ginger drinks, herbal tea, cooking, and traditional medicine.', 'herb', '500g', 0, NULL, NULL, 'สมุนไพรสดปลูกในดินภูเขา ลดการใช้สารเคมี', 'Fresh highland-grown herb, reduced chemical inputs', '[]'),
  (19, 1, 0, 'Hmong Melon, Father Bunchuay''s Plot', 'Fresh Hmong melon from Father Bunchuay''s plot at Ban Khun Sathan, Santha Sub-district, Na Noi, Nan. An heirloom variety native to the Hmong people — lightly fragrant, crisp, and refreshingly sweet. Eaten fresh or used in sour curry, clear soup, or salads.', 'vegetable', 'per piece (~400g)', 0, NULL, NULL, 'พืชพันธุ์พื้นเมืองม้ง ปลูกบนพื้นที่สูง ไม่ใช้สารเคมีสังเคราะห์', 'Hmong heirloom variety, highland-grown, no synthetic chemicals', '["โครงการหลวงขุนสถาน"]'),
  (32, 1, 0, 'Small Natural-Dye Canvas Tote Bag', 'Small canvas tote bag from the Natural-Dye Batik Project of Mahachai Witthayakom School. Dyed using locally sourced plant materials. Empowers students with vocational skills and income while studying, guided by the ethos of ''Nature, Wisdom, and Education''. Each bag is uniquely patterned — no two are identical.', 'textile', 'piece', 0, NULL, NULL, 'ผ้าแคนวาส ย้อมสีด้วยพืชธรรมชาติในท้องถิ่น (เช่น ครามธรรมชาติ ใบมะม่วง เปลือกไม้)', 'Canvas fabric dyed with locally sourced natural plant pigments (e.g. natural indigo, mango leaves, tree bark)', '[]'),
  (31, 1, 0, 'Large Natural-Dye Canvas Tote Bag', 'Large canvas tote bag from the Natural-Dye Batik Project of Mahachai Witthayakom School. Dyed using locally sourced plant materials. Created by students as part of vocational training for income generation, guided by ''Nature, Wisdom, and Education''. Spacious for everyday use; every bag uniquely patterned.', 'textile', 'piece', 0, NULL, NULL, 'ผ้าแคนวาสหนา ย้อมสีด้วยพืชธรรมชาติในท้องถิ่น (เช่น ครามธรรมชาติ ใบมะม่วง เปลือกไม้)', 'Heavy-weight canvas dyed with locally sourced natural plant pigments (e.g. natural indigo, mango leaves, tree bark)', '[]');

-- ManeeManao: new product, its listing and its images (cover and thumbnail: the first Glocal image).
INSERT INTO products (title, description, price, category, type, stock_quantity, isRecommend, user_id,
  unassigned_stock_quantity, next_gallery_image_number, community_id) VALUES
  ('ManeeManao น้ำมะนาวคั้นสดแช่แข็ง', 'น้ำมะนาวคั้นสดแช่แข็งจากบริษัท Chiangmai Bioveggie ผลิตจากมะนาว 100% ไม่ใส่กรดซิตริก ไม่ใส่วัตถุกันเสีย ไม่มีรสขม เก็บได้นานกว่า มาตรฐานสูง เหมาะสำหรับประกอบอาหารและทำเครื่องดื่มทุกประเภท', 0.00, 'อาหารแปรรูป', 'market', 0, 0, 11,
  0, 1, (SELECT id FROM communities WHERE slug = 'chiangmai-bioveggie'));
SET @maneemanao = LAST_INSERT_ID();
INSERT INTO `product_glocal_listings` (`product_id`, `is_published`, `is_pinned`, `title_en`, `description_en`, `glocal_category`, `unit`, `price_on_request`, `price_note_th`, `price_note_en`, `materials_th`, `materials_en`, `certifications`) VALUES
  (@maneemanao, 1, 0, 'ManeeManao Frozen Lime Juice', 'Frozen freshly-squeezed lime juice by Chiangmai Bioveggie Co., Ltd. Made from 100% lime with no citric acid, no preservatives, no bitterness, and longer shelf life. High quality certified. Ideal for cooking and all types of beverages.', 'food-beverage', 'pack', 1, 'ติดต่อสอบถามราคาส่งออก', 'Contact for export pricing', 'มะนาวแท้ 100% ไม่มีสารเติมแต่ง ไม่มีกรดซิตริก ไม่มีวัตถุกันเสีย', '100% natural lime — no additives, no citric acid, no preservatives', '["DFT Thailand Agricultural Product Innovation", "High Quality Standard"]');
INSERT INTO product_images (product_id, role, image_number, display_position, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES
  (@maneemanao, 'cover', NULL, NULL, CONCAT('products/cover/', @maneemanao, '/cover_', @maneemanao, '.jpg'), 'image/jpeg', 115748, 1790759680103, 1),
  (@maneemanao, 'thumbnail', NULL, NULL, CONCAT('products/thumbnail/', @maneemanao, '/thumbnail_', @maneemanao, '.jpg'), 'image/jpeg', 115748, 1790759680103, 1);

-- Glocal's two event items as events, with their Glocal cover image as thumbnail and poster.
INSERT INTO events (title, description, event_date, location, category, organizer, contact_phone, max_participants, current_participants, registration_deadline, status, isRecommended, community_id, created_at, updated_at) VALUES
  ('Thailand Exclusive Business Matching 2025 — ซาอุดีอาระเบีย & บาห์เรน', 'โปรแกรมจับคู่ธุรกิจสุดเอ็กซ์คลูซีฟโดยสมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA) พาผู้ประกอบการไทยเจาะตลาดตะวันออกกลางใน 2 ประเทศ 3 เมือง ได้แก่ ริยาด – ดัมมาม – มานามา ระยะเวลา 5 วัน 4 คืน วันที่ 3–7 ธันวาคม 2568 ราคา 120,000 บาท (net) รวมทุกอย่าง

รวมในราคา: ตั๋วเครื่องบินไป-กลับ / วีซ่า / ที่พัก / ค่าเดินทางภายในทริป / อาหาร / กิจกรรมเจรจาธุรกิจทั้งหมด

กำหนดการ
วันที่ 1 (3 ธันวาคม 2568): กรุงเทพฯ → ริยาด
วันที่ 2 (4 ธันวาคม 2568): Business Day ที่ริยาด
วันที่ 3 (5 ธันวาคม 2568): ริยาด → ดัมมาม → มานามา
วันที่ 4 (6 ธันวาคม 2568): Thai Festival in Bahrain 2025 (All-Day)
วันที่ 5 (7 ธันวาคม 2568): Market Survey และเยี่ยมชมตลาดบาห์เรน

ติดต่อ: 096-924-3629, 097-465-4955 · LINE OA @siamsaudi', '2025-12-03', 'ริยาด – ดัมมาม – มานามา (ซาอุดีอาระเบีย และบาห์เรน)', 'จับคู่ธุรกิจ', 'สมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA)', '096-924-3629', 0, 0, '2025-12-02', 'inactive', 1, (SELECT id FROM communities WHERE slug = 'toga-thai-trade-innovation'), NOW(), NOW());
SET @business_matching = LAST_INSERT_ID();
INSERT INTO event_images (event_id, role, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES
  (@business_matching, 'thumbnail', CONCAT('events/thumbnail/', @business_matching, '/thumbnail_', @business_matching, '.jpg'), 'image/jpeg', 777672, 1790759680111, 1),
  (@business_matching, 'poster', CONCAT('events/posterImage/', @business_matching, '/poster_', @business_matching, '.jpg'), 'image/jpeg', 777672, 1790759680111, 1);
INSERT INTO events (title, description, event_date, location, category, organizer, contact_phone, max_participants, current_participants, registration_deadline, status, isRecommended, community_id, created_at, updated_at) VALUES
  ('Thailand International Mega Fair 2025 Riyadh — บูธแสดงสินค้า', 'งานแสดงสินค้าไทยระดับนานาชาติ ครั้งที่ 3 ณ ริยาด ซาอุดีอาระเบีย วันที่ 7–9 ธันวาคม 2568 ที่ Riyadh International Convention & Exhibition Center (RICEC) โอกาสเชื่อมโยงเครือข่ายธุรกิจและขยายตลาดสู่ซาอุดีอาระเบีย จัดโดย Index Creative Village

รวมในแพ็กเกจ: พื้นที่บูธ / สิทธิพิเศษในงาน / โอกาส Networking กับนักธุรกิจซาอุดีอาระเบีย

งานจัดปีละครั้ง เป็นโอกาสสำคัญในการสำรวจตลาดซาอุดีอาระเบียและสร้างความสัมพันธ์กับคู่ค้าในภูมิภาค

จองบูธ: 087-333-5439, 083-989-6807, 098-828-7222 · Facebook internationalmegafairsaudi', '2025-12-07', 'Riyadh International Convention & Exhibition Center (RICEC), ริยาด ซาอุดีอาระเบีย', 'งานแสดงสินค้า', 'Index Creative Village', '087-333-5439', 0, 0, NULL, 'inactive', 0, (SELECT id FROM communities WHERE slug = 'index-creative-village'), NOW(), NOW());
SET @mega_fair = LAST_INSERT_ID();
INSERT INTO event_images (event_id, role, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES
  (@mega_fair, 'thumbnail', CONCAT('events/thumbnail/', @mega_fair, '/thumbnail_', @mega_fair, '.jpg'), 'image/jpeg', 190415, 1790759680107, 1),
  (@mega_fair, 'poster', CONCAT('events/posterImage/', @mega_fair, '/poster_', @mega_fair, '.jpg'), 'image/jpeg', 190415, 1790759680107, 1);

SELECT @maneemanao AS maneemanao_product_id, @business_matching AS business_matching_event_id, @mega_fair AS mega_fair_event_id;
COMMIT;
