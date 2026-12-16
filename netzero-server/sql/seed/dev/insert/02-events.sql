-- Development-only current image fixture: events. Apply after canonical INSERT files.
INSERT INTO events (id, title, event_date, max_participants, current_participants, status, isRecommended) VALUES (1, 'nan forum', '2025-10-31 09:51:00', 50, 0, 'active', 0);

-- Glocal's two event items (products.json prod-evt-001 and prod-evt-002, 2026-12-16) as
-- development events 9001 and 9002. Both took place in December 2025, so they are completed.
SET NAMES utf8mb4;
INSERT IGNORE INTO events (id, title, description, event_date, location, category, organizer, contact_phone, max_participants, current_participants, registration_deadline, status, isRecommended, community_id) VALUES
  (9001, 'Thailand Exclusive Business Matching 2025 — ซาอุดีอาระเบีย & บาห์เรน', 'โปรแกรมจับคู่ธุรกิจสุดเอ็กซ์คลูซีฟโดยสมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA) พาผู้ประกอบการไทยเจาะตลาดตะวันออกกลางใน 2 ประเทศ 3 เมือง ได้แก่ ริยาด – ดัมมาม – มานามา ระยะเวลา 5 วัน 4 คืน วันที่ 3–7 ธันวาคม 2568 ราคา 120,000 บาท (net) รวมทุกอย่าง

รวมในราคา: ตั๋วเครื่องบินไป-กลับ / วีซ่า / ที่พัก / ค่าเดินทางภายในทริป / อาหาร / กิจกรรมเจรจาธุรกิจทั้งหมด

กำหนดการ
วันที่ 1 (3 ธันวาคม 2568): กรุงเทพฯ → ริยาด
วันที่ 2 (4 ธันวาคม 2568): Business Day ที่ริยาด
วันที่ 3 (5 ธันวาคม 2568): ริยาด → ดัมมาม → มานามา
วันที่ 4 (6 ธันวาคม 2568): Thai Festival in Bahrain 2025 (All-Day)
วันที่ 5 (7 ธันวาคม 2568): Market Survey และเยี่ยมชมตลาดบาห์เรน

ติดต่อ: 096-924-3629, 097-465-4955 · LINE OA @siamsaudi', '2025-12-03 00:00:00', 'ริยาด – ดัมมาม – มานามา (ซาอุดีอาระเบีย และบาห์เรน)', 'จับคู่ธุรกิจ', 'สมาคมการค้าและนวัตกรรมไทยสู่สากล (TOGA)', '096-924-3629', 0, 0, '2025-12-02 23:59:59', 'completed', 1, (SELECT id FROM communities WHERE slug = 'toga-thai-trade-innovation')),
  (9002, 'Thailand International Mega Fair 2025 Riyadh — บูธแสดงสินค้า', 'งานแสดงสินค้าไทยระดับนานาชาติ ครั้งที่ 3 ณ ริยาด ซาอุดีอาระเบีย วันที่ 7–9 ธันวาคม 2568 ที่ Riyadh International Convention & Exhibition Center (RICEC) โอกาสเชื่อมโยงเครือข่ายธุรกิจและขยายตลาดสู่ซาอุดีอาระเบีย จัดโดย Index Creative Village

รวมในแพ็กเกจ: พื้นที่บูธ / สิทธิพิเศษในงาน / โอกาส Networking กับนักธุรกิจซาอุดีอาระเบีย

งานจัดปีละครั้ง เป็นโอกาสสำคัญในการสำรวจตลาดซาอุดีอาระเบียและสร้างความสัมพันธ์กับคู่ค้าในภูมิภาค

จองบูธ: 087-333-5439, 083-989-6807, 098-828-7222 · Facebook internationalmegafairsaudi', '2025-12-07 00:00:00', 'Riyadh International Convention & Exhibition Center (RICEC), ริยาด ซาอุดีอาระเบีย', 'งานแสดงสินค้า', 'Index Creative Village', '087-333-5439', 0, 0, NULL, 'completed', 0, (SELECT id FROM communities WHERE slug = 'index-creative-village'));
