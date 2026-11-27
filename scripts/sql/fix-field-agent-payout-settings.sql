-- Field agent payout settings + wallet petrol columns (MySQL)
-- Safe to re-run.

SET @db := DATABASE();

-- Settings table
CREATE TABLE IF NOT EXISTS `field_agent_payout_settings` (
  `id` char(36) NOT NULL,
  `case_price` decimal(12,2) NOT NULL DEFAULT 50.00,
  `petrol_rate_per_km` decimal(12,2) NOT NULL DEFAULT 12.00,
  `updated_by` char(36) NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seed default row if empty
INSERT INTO `field_agent_payout_settings` (`id`, `case_price`, `petrol_rate_per_km`)
SELECT UUID(), 50.00, 12.00
WHERE NOT EXISTS (SELECT 1 FROM `field_agent_payout_settings` LIMIT 1);

-- Wallet petrol_balance
SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'field_agent_wallets' AND COLUMN_NAME = 'petrol_balance'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `field_agent_wallets` ADD COLUMN `petrol_balance` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `balance`',
  'SELECT ''OK: petrol_balance exists'' AS info'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Transaction breakdown columns
SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'field_agent_wallet_transactions' AND COLUMN_NAME = 'case_amount'
);
SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `field_agent_wallet_transactions`
     ADD COLUMN `case_amount` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `amount`,
     ADD COLUMN `petrol_amount` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `case_amount`,
     ADD COLUMN `distance_km` DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER `petrol_amount`,
     ADD COLUMN `petrol_rate_per_km` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `distance_km`',
  'SELECT ''OK: case/petrol columns exist'' AS info'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill old rows: treat full amount as case fee
UPDATE `field_agent_wallet_transactions`
SET `case_amount` = `amount`, `petrol_amount` = 0
WHERE (`case_amount` IS NULL OR `case_amount` = 0) AND `petrol_amount` = 0 AND `amount` > 0;
