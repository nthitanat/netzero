-- Product single source, Part B: remove (2026-12-18). Written for production.
-- Design: docs/server/implementation-plans/2026-12-18-product-single-source-design.md, sections 3, 5 and 8.
--
-- Drops the 6 old product_glocal_listings columns that Part A (-a.sql) copied onto products:
-- glocal_category, unit (now unit_en), price_on_request, price_note_th, materials_th and
-- certifications. products and the other listing columns, keys and rows stay as they are.
--
-- Rollout (design section 8, step 6): run only after Part A, the NetZero and Glocal releases and
-- the release check have passed. Take and verify a backup first. After this file, going back means
-- restoring the backup. Not safe to apply twice: the preflight refuses a second run.
-- Run with the mysql client's default stop-on-error, never with --force: the checks below only
-- stop the run if the client stops at the first error.
-- Recovery: if every_category_a_code refuses because the old code wrote a Thai category between
-- Part A and the NetZero release, re-map those products with Part A's unlisted-product CASE
-- (ผักผลไม้ -> fruit-vegetable, เครื่องใช้ -> utensil, อาหารแปรรูป -> food-beverage,
-- ของใช้ในครัวเรือน -> household, อื่นๆ -> other), then run this file again.
--
-- Each check raises "Subquery returns more than 1 row" and stops the file before the DROP.
SET NAMES utf8mb4;

-- Preflight: Part A ran and its result still holds.
SELECT IF(COUNT(*) = 6, 1, (SELECT 1 UNION SELECT 2)) AS part_a_columns_present FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND (
    (TABLE_NAME = 'products'
      AND COLUMN_NAME IN ('price_on_request', 'price_note_th', 'unit_th', 'materials_th', 'certifications'))
    OR (TABLE_NAME = 'product_glocal_listings' AND COLUMN_NAME = 'unit_en'));
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS every_category_a_code FROM products
  WHERE category IS NULL OR CAST(category AS BINARY) NOT IN
    ('fruit-vegetable', 'herb', 'food-beverage', 'textile', 'utensil', 'household', 'other');
SELECT IF(COUNT(*) = 6, 1, (SELECT 1 UNION SELECT 2)) AS old_listing_columns_present FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_glocal_listings' AND COLUMN_NAME IN
    ('glocal_category', 'unit', 'price_on_request', 'price_note_th', 'materials_th', 'certifications');

-- Drop the old listing columns (DDL: commits implicitly). idx_product_glocal_listings_published stays.
ALTER TABLE product_glocal_listings
  DROP COLUMN `glocal_category`,
  DROP COLUMN `unit`,
  DROP COLUMN `price_on_request`,
  DROP COLUMN `price_note_th`,
  DROP COLUMN `materials_th`,
  DROP COLUMN `certifications`;

-- After: the listing columns, for the release record.
SELECT COLUMN_NAME FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_glocal_listings' ORDER BY ORDINAL_POSITION;
