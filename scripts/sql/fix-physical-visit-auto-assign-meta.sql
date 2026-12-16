-- Visit-level auto-assign decline history + retry metadata
SET @db := DATABASE();

SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'physical_verification_visits'
    AND COLUMN_NAME = 'auto_assign_meta'
);

SET @sql := IF(
  @exists = 0,
  'ALTER TABLE physical_verification_visits ADD COLUMN auto_assign_meta JSON NULL AFTER form_auto_approved',
  'SELECT ''auto_assign_meta already exists'' AS info'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
