-- Idempotent: hierarchy columns for Role Management ↔ Sidebar sync
-- Safe to re-run.

SET @db := DATABASE();

SET @exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'app_modules' AND COLUMN_NAME = 'parent_code'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `app_modules` ADD COLUMN `parent_code` VARCHAR(100) NULL AFTER `code`',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'app_modules' AND COLUMN_NAME = 'is_group'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `app_modules` ADD COLUMN `is_group` TINYINT(1) NOT NULL DEFAULT 0 AFTER `parent_code`',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE INDEX IF NOT EXISTS `idx_app_modules_parent_code` ON `app_modules` (`parent_code`);
