-- Product single source, Part A: add and copy (2026-12-18). Written for production.
-- Design: docs/server/implementation-plans/2026-12-18-product-single-source-design.md, sections 3-5 and 8.
--
-- What this file does, without dropping, renaming or overwriting any listing value:
--   * products gains price_on_request, price_note_th, unit_th, materials_th and certifications
--     (after community_id); product_glocal_listings gains unit_en (after price_note_en).
--   * A product with a Glocal listing takes the listing's price_on_request, price_note_th,
--     materials_th and certifications; the listing's unit is copied to unit_en. Values are copied
--     as they are. Products without a listing get price_on_request = 0 and empty new fields.
--   * products.category becomes one of the 7 codes. A listed product takes its Glocal category
--     (vegetable and fruit -> fruit-vegetable; herb, textile and food-beverage stay). Every other
--     product maps from its NetZero category: ผักผลไม้ -> fruit-vegetable, เครื่องใช้ -> utensil,
--     อาหารแปรรูป -> food-beverage, ของใช้ในครัวเรือน -> household, อื่นๆ -> other.
--   * updated_at keeps its value on both tables.
--   * product_glocal_listings.glocal_category becomes nullable with no value by default, so the new
--     NetZero, which no longer writes it, can save listings until Part B drops it.
-- The old listing columns stay, so the running NetZero keeps working; it shows the category code
-- instead of the Thai name until the new NetZero is live. Part B (-b.sql) drops them later.
--
-- Rollout (design section 8): take and verify a full database backup first, and a catalog capture;
-- rehearse on a restored copy. Apply this file, then release NetZero, then Glocal; run Part B only
-- after the release check passes. Not safe to apply twice: the preflight refuses a second run.
-- Pause product and listing edits from Part A until the Glocal release is live, and run Part A,
-- the NetZero release and the Glocal release back to back: the old code still writes a listing's
-- Thai fields and Glocal category to the old listing columns, which Part A has already copied and
-- Part B drops; and from the NetZero release until the Glocal release, the old Glocal's listing
-- saves are refused with 400 because they still send the old listing keys.
-- Run with the mysql client's default stop-on-error (for example `mysql netzero < file`), never
-- with --force: the checks below only stop the run if the client stops at the first error.
--
-- MySQL commits DDL implicitly, so every check that can refuse the run comes before the first
-- ALTER, and the copy is verified inside its transaction before COMMIT. Each check raises
-- "Subquery returns more than 1 row" and stops the file when it fails. A failure after the ALTERs
-- leaves only empty new columns; recover by restoring the backup.
SET NAMES utf8mb4;

-- Preflight: the counts this file keeps (compare with the backup: 25 products, 10 listings).
SET @products_before = (SELECT COUNT(*) FROM products);
SET @listings_before = (SELECT COUNT(*) FROM product_glocal_listings);
SELECT @products_before AS products_before, @listings_before AS listings_before;
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS new_columns_absent FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND (
    (TABLE_NAME = 'products'
      AND COLUMN_NAME IN ('price_on_request', 'price_note_th', 'unit_th', 'materials_th', 'certifications'))
    OR (TABLE_NAME = 'product_glocal_listings' AND COLUMN_NAME = 'unit_en'));
SELECT IF(COUNT(*) = 7, 1, (SELECT 1 UNION SELECT 2)) AS old_columns_present FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND (
    (TABLE_NAME = 'products' AND COLUMN_NAME = 'community_id')
    OR (TABLE_NAME = 'product_glocal_listings' AND COLUMN_NAME IN
      ('glocal_category', 'unit', 'price_on_request', 'price_note_th', 'materials_th', 'certifications')));
-- Every listing has one of the five Glocal categories it can map from (no `event`, no other value).
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS listing_categories_map FROM product_glocal_listings
  WHERE glocal_category IS NULL
    OR CAST(glocal_category AS BINARY) NOT IN ('vegetable', 'fruit', 'herb', 'textile', 'food-beverage');
-- Every product without a listing has one of the five NetZero categories.
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS product_categories_map FROM products p
  LEFT JOIN product_glocal_listings l ON l.product_id = p.id
  WHERE l.product_id IS NULL AND (p.category IS NULL
    OR CAST(p.category AS BINARY) NOT IN ('ผักผลไม้', 'เครื่องใช้', 'อาหารแปรรูป', 'ของใช้ในครัวเรือน', 'อื่นๆ'));
-- A price-on-request listing's product has price 0, as the new code requires.
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS price_on_request_priced_zero FROM product_glocal_listings l
  JOIN products p ON p.id = l.product_id
  WHERE l.price_on_request = 1 AND p.price <> 0;

-- Add the new columns, and let the old glocal_category go unwritten (DDL: commits implicitly).
ALTER TABLE products
  ADD COLUMN `price_on_request` tinyint(1) NOT NULL DEFAULT '0' AFTER `community_id`,
  ADD COLUMN `price_note_th` varchar(255) DEFAULT NULL AFTER `price_on_request`,
  ADD COLUMN `unit_th` varchar(100) DEFAULT NULL AFTER `price_note_th`,
  ADD COLUMN `materials_th` text AFTER `unit_th`,
  ADD COLUMN `certifications` json DEFAULT NULL AFTER `materials_th`;
ALTER TABLE product_glocal_listings
  ADD COLUMN `unit_en` varchar(100) DEFAULT NULL AFTER `price_note_en`;
ALTER TABLE product_glocal_listings
  MODIFY `glocal_category` varchar(50) NULL DEFAULT NULL;

START TRANSACTION;

-- Copy the listing facts and Thai text onto the product, and the unit to unit_en.
UPDATE products p JOIN product_glocal_listings l ON l.product_id = p.id
  SET p.price_on_request = l.price_on_request,
      p.price_note_th = l.price_note_th,
      p.materials_th = l.materials_th,
      p.certifications = l.certifications,
      p.updated_at = p.updated_at,
      l.unit_en = l.unit,
      l.updated_at = l.updated_at;

-- Categories: listed products first, from their Glocal category.
UPDATE products p JOIN product_glocal_listings l ON l.product_id = p.id
  SET p.category = CASE CAST(l.glocal_category AS BINARY)
        WHEN 'vegetable' THEN 'fruit-vegetable'
        WHEN 'fruit' THEN 'fruit-vegetable'
        WHEN 'herb' THEN 'herb'
        WHEN 'textile' THEN 'textile'
        WHEN 'food-beverage' THEN 'food-beverage'
      END,
      p.updated_at = p.updated_at;

-- Then every other product, from its NetZero category.
UPDATE products p LEFT JOIN product_glocal_listings l ON l.product_id = p.id
  SET p.category = CASE CAST(p.category AS BINARY)
        WHEN 'ผักผลไม้' THEN 'fruit-vegetable'
        WHEN 'เครื่องใช้' THEN 'utensil'
        WHEN 'อาหารแปรรูป' THEN 'food-beverage'
        WHEN 'ของใช้ในครัวเรือน' THEN 'household'
        WHEN 'อื่นๆ' THEN 'other'
      END,
      p.updated_at = p.updated_at
  WHERE l.product_id IS NULL;

-- Verification, inside the transaction: a failure stops the file before COMMIT, and the session
-- ending rolls the copy back.
SELECT IF(COUNT(*) = @products_before, 1, (SELECT 1 UNION SELECT 2)) AS products_count_unchanged FROM products;
SELECT IF(COUNT(*) = @listings_before, 1, (SELECT 1 UNION SELECT 2)) AS listings_count_unchanged
  FROM product_glocal_listings;
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS copied_values_equal FROM products p
  JOIN product_glocal_listings l ON l.product_id = p.id
  WHERE NOT (p.price_on_request <=> l.price_on_request
    AND CAST(p.price_note_th AS BINARY) <=> CAST(l.price_note_th AS BINARY)
    AND CAST(p.materials_th AS BINARY) <=> CAST(l.materials_th AS BINARY)
    AND p.certifications <=> l.certifications
    AND CAST(l.unit_en AS BINARY) <=> CAST(l.unit AS BINARY)
    AND p.unit_th IS NULL);
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS unlisted_new_fields_empty FROM products p
  LEFT JOIN product_glocal_listings l ON l.product_id = p.id
  WHERE l.product_id IS NULL AND NOT (p.price_on_request = 0 AND p.price_note_th IS NULL
    AND p.unit_th IS NULL AND p.materials_th IS NULL AND p.certifications IS NULL);
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS listed_category_from_glocal FROM products p
  JOIN product_glocal_listings l ON l.product_id = p.id
  WHERE CAST(p.category AS BINARY) <> IF(CAST(l.glocal_category AS BINARY) IN ('vegetable', 'fruit'),
    CAST('fruit-vegetable' AS BINARY), CAST(l.glocal_category AS BINARY));
SELECT IF(COUNT(*) = 0, 1, (SELECT 1 UNION SELECT 2)) AS every_category_a_code FROM products
  WHERE category IS NULL OR CAST(category AS BINARY) NOT IN
    ('fruit-vegetable', 'herb', 'food-beverage', 'textile', 'utensil', 'household', 'other');
SELECT IF(COUNT(*) = 1, 1, (SELECT 1 UNION SELECT 2)) AS listing_category_optional FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_glocal_listings'
    AND COLUMN_NAME = 'glocal_category' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL;

COMMIT;

-- After: categories and listing count, for the release record.
SELECT category, COUNT(*) AS products FROM products GROUP BY category ORDER BY category;
SELECT COUNT(*) AS listings_with_unit_en FROM product_glocal_listings WHERE unit_en IS NOT NULL;
