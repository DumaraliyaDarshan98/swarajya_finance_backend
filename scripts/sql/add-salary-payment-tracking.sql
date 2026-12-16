-- Salary Payment Tracking: payables, payments, audits + FA salary structure
-- Safe to re-run (IF NOT EXISTS / INFORMATION_SCHEMA checks).

CREATE TABLE IF NOT EXISTS employee_salary_payables (
  id CHAR(36) NOT NULL PRIMARY KEY,
  payee_type VARCHAR(32) NOT NULL,
  payee_user_id CHAR(36) NOT NULL,
  payee_profile_id CHAR(36) NULL,
  payee_name VARCHAR(255) NOT NULL,
  payee_code VARCHAR(64) NULL,
  pay_year INT NOT NULL,
  pay_month INT NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  total_salary DECIMAL(14,2) NOT NULL DEFAULT 0,
  amount_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
  balance_due DECIMAL(14,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  salary_structure_snapshot JSON NULL,
  notes TEXT NULL,
  generated_by_user_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY UQ_salary_payable_period (payee_type, payee_user_id, pay_year, pay_month),
  KEY IDX_salary_payable_period (pay_year, pay_month),
  KEY IDX_salary_payable_status (status),
  KEY IDX_salary_payable_user (payee_user_id)
);

CREATE TABLE IF NOT EXISTS employee_salary_payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  payable_id CHAR(36) NOT NULL,
  payee_name VARCHAR(255) NOT NULL,
  pay_year INT NOT NULL,
  pay_month INT NOT NULL,
  total_salary_amount DECIMAL(14,2) NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_date DATE NOT NULL,
  payment_method VARCHAR(32) NOT NULL,
  transaction_reference VARCHAR(120) NULL,
  cheque_number VARCHAR(64) NULL,
  cheque_bank VARCHAR(120) NULL,
  cheque_date DATE NULL,
  remarks TEXT NULL,
  recorded_by_user_id CHAR(36) NULL,
  expense_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY IDX_salary_payments_payable (payable_id),
  KEY IDX_salary_payments_date (payment_date),
  CONSTRAINT FK_salary_payments_payable FOREIGN KEY (payable_id)
    REFERENCES employee_salary_payables(id) ON DELETE CASCADE
);

-- Prevent duplicate transaction refs for the same payable (NULLs allowed multiple times in MySQL unique)
SET @idx_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'employee_salary_payments'
    AND INDEX_NAME = 'UQ_salary_payment_ref'
);
SET @sql := IF(@idx_exists = 0,
  'CREATE UNIQUE INDEX UQ_salary_payment_ref ON employee_salary_payments (payable_id, transaction_reference)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS employee_salary_payment_audits (
  id CHAR(36) NOT NULL PRIMARY KEY,
  payable_id CHAR(36) NOT NULL,
  payment_id CHAR(36) NULL,
  action VARCHAR(64) NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NULL,
  details TEXT NULL,
  actor_user_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY IDX_salary_audit_payable (payable_id)
);

-- Field agent salary structure (reuse IU SalaryStructure shape)
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'field_assistants'
    AND COLUMN_NAME = 'salary_structure'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE field_assistants ADD COLUMN salary_structure JSON NULL AFTER remarks',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Lookup index for salary payment → expense sync (skip if business_expenses not yet created)
SET @table_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'business_expenses'
);
SET @idx_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'business_expenses'
    AND INDEX_NAME = 'IDX_business_expenses_source'
);
SET @sql := IF(@table_exists > 0 AND @idx_exists = 0,
  'CREATE INDEX IDX_business_expenses_source ON business_expenses (source_type, source_id)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
