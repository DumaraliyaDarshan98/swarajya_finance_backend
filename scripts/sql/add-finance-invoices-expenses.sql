-- Finance: client invoices, payments, business expenses, MIS billed markers
-- Safe to re-run (IF NOT EXISTS / INFORMATION_SCHEMA checks).

-- MIS billed linkage
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'physical_verification_mis'
    AND COLUMN_NAME = 'invoice_id'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE physical_verification_mis ADD COLUMN invoice_id CHAR(36) NULL, ADD COLUMN billed_at DATETIME NULL, ADD INDEX IDX_pvm_invoice_id (invoice_id)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS client_invoices (
  id CHAR(36) NOT NULL PRIMARY KEY,
  client_id CHAR(36) NOT NULL,
  client_name VARCHAR(255) NULL,
  client_email VARCHAR(255) NULL,
  invoice_number VARCHAR(64) NOT NULL,
  billing_year INT NOT NULL,
  billing_month INT NOT NULL,
  period_from DATE NOT NULL,
  period_to DATE NOT NULL,
  issued_at DATETIME NOT NULL,
  due_date DATE NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  subtotal DECIMAL(14,2) NOT NULL DEFAULT 0,
  tax_total DECIMAL(14,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  amount_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
  balance_due DECIMAL(14,2) NOT NULL DEFAULT 0,
  pdf_path VARCHAR(500) NULL,
  pdf_url VARCHAR(500) NULL,
  email_sent_at DATETIME NULL,
  created_by_user_id CHAR(36) NULL,
  notes TEXT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY UQ_client_invoices_number (invoice_number),
  KEY IDX_client_invoice_period (client_id, billing_year, billing_month),
  KEY IDX_client_invoices_client (client_id),
  KEY IDX_client_invoices_status (status)
);

CREATE TABLE IF NOT EXISTS invoice_line_items (
  id CHAR(36) NOT NULL PRIMARY KEY,
  invoice_id CHAR(36) NOT NULL,
  mis_id CHAR(36) NULL,
  physical_verification_id CHAR(36) NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'MIS',
  description VARCHAR(500) NOT NULL,
  quantity DECIMAL(12,2) NOT NULL DEFAULT 1,
  unit_rate DECIMAL(14,2) NOT NULL DEFAULT 0,
  amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  meta_json JSON NULL,
  KEY IDX_invoice_line_invoice (invoice_id),
  CONSTRAINT FK_invoice_line_invoice FOREIGN KEY (invoice_id) REFERENCES client_invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  invoice_id CHAR(36) NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_date DATE NOT NULL,
  payment_method VARCHAR(32) NOT NULL,
  transaction_reference VARCHAR(120) NULL,
  cheque_number VARCHAR(64) NULL,
  cheque_bank VARCHAR(120) NULL,
  cheque_date DATE NULL,
  remarks TEXT NULL,
  recorded_by_user_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY IDX_invoice_payments_invoice (invoice_id),
  CONSTRAINT FK_invoice_payments_invoice FOREIGN KEY (invoice_id) REFERENCES client_invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS business_expenses (
  id CHAR(36) NOT NULL PRIMARY KEY,
  category VARCHAR(40) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  amount DECIMAL(14,2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  expense_date DATE NOT NULL,
  expense_year INT NOT NULL,
  expense_month INT NOT NULL,
  user_id CHAR(36) NULL,
  user_name VARCHAR(255) NULL,
  source_type VARCHAR(64) NULL,
  source_id VARCHAR(64) NULL,
  created_by_user_id CHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY IDX_business_expenses_category (category),
  KEY IDX_business_expenses_date (expense_date),
  KEY IDX_business_expenses_ym (expense_year, expense_month)
);
