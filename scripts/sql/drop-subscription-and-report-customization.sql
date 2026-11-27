-- Remove subscription plans / report customizations and clients.subscription_plan_id.
-- Safe to re-run (skips missing FK/column/tables).

-- Drop FK on clients.subscription_plan_id if present
SET @fk := (
  SELECT CONSTRAINT_NAME
  FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'clients'
    AND COLUMN_NAME = 'subscription_plan_id'
    AND REFERENCED_TABLE_NAME IS NOT NULL
  LIMIT 1
);
SET @sql := IF(
  @fk IS NOT NULL,
  CONCAT('ALTER TABLE `clients` DROP FOREIGN KEY `', @fk, '`'),
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Drop clients.subscription_plan_id if present
SET @col := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'clients'
    AND COLUMN_NAME = 'subscription_plan_id'
);
SET @sql := IF(
  @col > 0,
  'ALTER TABLE `clients` DROP COLUMN `subscription_plan_id`',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

DROP TABLE IF EXISTS `report_customizations`;
DROP TABLE IF EXISTS `subscription_plans`;

DELETE rp
FROM role_permissions rp
INNER JOIN app_modules am ON rp.module_id = am.id
WHERE am.code IN ('SUBSCRIPTION', 'REPORT_CUSTOMIZATION');

DELETE FROM app_modules
WHERE code IN ('SUBSCRIPTION', 'REPORT_CUSTOMIZATION');

INSERT INTO app_modules (id, name, code, description, sort_order, created_at)
SELECT UUID(), 'Billing', 'BILLING', 'Billing rates and usage', 16, NOW(6)
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM app_modules WHERE code = 'BILLING');