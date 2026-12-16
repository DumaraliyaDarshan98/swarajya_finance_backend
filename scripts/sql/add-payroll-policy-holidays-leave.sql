-- Payroll policy: work week / paid leave settings (via super_admin_settings),
-- company holidays (year-wise), employee leave balance + ledger, IU joining_date.
-- Safe to re-run.

-- Internal user joining date (used for leave entitlement / pro-rata)
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'joining_date'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE users ADD COLUMN joining_date DATE NULL AFTER salary_structure',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Seed default payroll settings if missing
INSERT INTO super_admin_settings (`key`, `value`, description, category, status)
SELECT 'WORK_WEEK_DAYS', '5', 'Working days per week: 4 (Mon–Thu) or 5 (Mon–Fri)', 'Payroll', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM super_admin_settings WHERE `key` = 'WORK_WEEK_DAYS');

INSERT INTO super_admin_settings (`key`, `value`, description, category, status)
SELECT 'ANNUAL_PAID_LEAVE_DAYS', '12', 'Paid leave days entitled per calendar year (pro-rated from joining date)', 'Payroll', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM super_admin_settings WHERE `key` = 'ANNUAL_PAID_LEAVE_DAYS');

CREATE TABLE IF NOT EXISTS company_holidays (
  id CHAR(36) NOT NULL PRIMARY KEY,
  holiday_year INT NOT NULL,
  holiday_date DATE NOT NULL,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY UQ_company_holiday_date (holiday_date),
  KEY IDX_company_holiday_year (holiday_year),
  KEY IDX_company_holiday_active (is_active)
);

CREATE TABLE IF NOT EXISTS employee_leave_balances (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  leave_year INT NOT NULL,
  entitled_days DECIMAL(8,2) NOT NULL DEFAULT 0,
  used_days DECIMAL(8,2) NOT NULL DEFAULT 0,
  balance_days DECIMAL(8,2) NOT NULL DEFAULT 0,
  joining_date DATE NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY UQ_leave_balance_user_year (user_id, leave_year),
  KEY IDX_leave_balance_year (leave_year)
);

CREATE TABLE IF NOT EXISTS employee_leave_ledger (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  leave_year INT NOT NULL,
  leave_month INT NULL,
  entry_type VARCHAR(32) NOT NULL,
  days DECIMAL(8,2) NOT NULL DEFAULT 0,
  source VARCHAR(32) NOT NULL DEFAULT 'SYSTEM',
  salary_payable_id CHAR(36) NULL,
  notes TEXT NULL,
  created_by_user_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY IDX_leave_ledger_user_year (user_id, leave_year),
  KEY IDX_leave_ledger_payable (salary_payable_id)
);
