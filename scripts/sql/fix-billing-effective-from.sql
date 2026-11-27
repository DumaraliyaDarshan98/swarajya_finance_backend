-- =============================================================================
-- Billing rate versioning: add effective_from (+ notes)
-- Safe to re-run.
-- =============================================================================

SET @db := DATABASE();

-- effective_from
SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'billing_rate_configs'
    AND COLUMN_NAME = 'effective_from'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `billing_rate_configs`
     ADD COLUMN `effective_from` DATE NULL AFTER `id`',
  'SELECT ''OK: effective_from exists'' AS info'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- notes
SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'billing_rate_configs'
    AND COLUMN_NAME = 'notes'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `billing_rate_configs`
     ADD COLUMN `notes` VARCHAR(500) NULL AFTER `updated_by`',
  'SELECT ''OK: notes exists'' AS info'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill null effective_from from created_at (or a safe epoch)
UPDATE `billing_rate_configs`
SET `effective_from` = DATE(COALESCE(`created_at`, '2000-01-01'))
WHERE `effective_from` IS NULL;

-- Enforce NOT NULL after backfill
ALTER TABLE `billing_rate_configs`
  MODIFY COLUMN `effective_from` DATE NOT NULL;

-- Helpful index
SET @idx := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'billing_rate_configs'
    AND INDEX_NAME = 'IDX_billing_rate_effective_from'
);
SET @sql := IF(
  @idx = 0,
  'CREATE INDEX `IDX_billing_rate_effective_from` ON `billing_rate_configs` (`effective_from`)',
  'SELECT ''OK: index exists'' AS info'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
