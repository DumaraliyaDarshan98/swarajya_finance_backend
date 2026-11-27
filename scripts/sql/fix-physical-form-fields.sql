-- Physical verification form field upgrades
-- Adds verification_sub_category + complete_remarks JSON.

SET @db := DATABASE();

SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'physical_verifications'
    AND COLUMN_NAME = 'verification_sub_category'
);

SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE physical_verifications ADD COLUMN verification_sub_category VARCHAR(100) NULL AFTER fi_type',
  'SELECT ''verification_sub_category already exists'' AS info'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @remarks_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'physical_verifications'
    AND COLUMN_NAME = 'complete_remarks'
);

SET @sql2 := IF(
  @remarks_exists = 0,
  'ALTER TABLE physical_verifications ADD COLUMN complete_remarks JSON NULL AFTER complete_remark',
  'SELECT ''complete_remarks already exists'' AS info'
);
PREPARE stmt2 FROM @sql2;
EXECUTE stmt2;
DEALLOCATE PREPARE stmt2;

-- Migrate legacy single complete_remark text into complete_remarks JSON when empty.
UPDATE physical_verifications
SET complete_remarks = JSON_ARRAY(JSON_OBJECT('title', '', 'remark', complete_remark))
WHERE complete_remark IS NOT NULL
  AND TRIM(complete_remark) <> ''
  AND (complete_remarks IS NULL OR JSON_LENGTH(complete_remarks) = 0);
