-- Add salary structure JSON column for internal users.
-- Run against the app DB when DB_SYNCHRONIZE=false.
-- Safe to re-run: skips when column already exists.

SET @col_exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'salary_structure'
);

SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE `users` ADD COLUMN `salary_structure` JSON NULL AFTER `additional_cert_url`',
  'SELECT ''users.salary_structure already exists'' AS info'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
