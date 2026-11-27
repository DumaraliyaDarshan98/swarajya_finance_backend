-- =============================================================================
-- Field agent wallet schema patch (MySQL)
-- Fixes: Unknown column 'reserved_balance' on field_agent_wallets
-- Safe to re-run: skips columns/tables that already exist
--
-- Usage (local or server):
--   mysql -u <user> -p <database> < scripts/sql/fix-field-agent-wallet-schema.sql
-- Or from MySQL Workbench / phpMyAdmin: paste and run.
-- =============================================================================

-- Add reserved_balance (pending withdrawals held here)
SET @db := DATABASE();

SET @exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'field_agent_wallets'
    AND COLUMN_NAME = 'reserved_balance'
);

SET @sql := IF(
  @exists = 0,
  'ALTER TABLE `field_agent_wallets`
     ADD COLUMN `reserved_balance` DECIMAL(12,2) NOT NULL DEFAULT 0
     AFTER `balance`',
  'SELECT ''OK: field_agent_wallets.reserved_balance already exists'' AS info'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Ensure withdrawal requests table exists (created by TypeORM when sync is on)
CREATE TABLE IF NOT EXISTS `field_agent_withdrawal_requests` (
  `id` char(36) NOT NULL,
  `field_agent_user_id` char(36) NOT NULL,
  `field_agent_name` varchar(255) NULL,
  `field_agent_code` varchar(50) NULL,
  `field_agent_email` varchar(255) NULL,
  `amount` decimal(12,2) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'PENDING',
  `bank_account_id` char(36) NULL,
  `bank_name` varchar(255) NOT NULL,
  `account_number` varchar(100) NOT NULL,
  `account_type` varchar(100) NULL,
  `branch` varchar(255) NULL,
  `ifsc` varchar(20) NOT NULL,
  `upi_id` varchar(255) NULL,
  `remarks` varchar(500) NULL,
  `admin_remarks` varchar(500) NULL,
  `reviewed_by` char(36) NULL,
  `reviewed_at` timestamp NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_fa_withdrawal_agent` (`field_agent_user_id`),
  KEY `IDX_fa_withdrawal_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
