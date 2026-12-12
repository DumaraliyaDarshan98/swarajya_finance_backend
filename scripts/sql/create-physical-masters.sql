-- Physical verification masters (types, sub categories, products)
-- Verification types are keyed by primary id only (no code column).

CREATE TABLE IF NOT EXISTS physical_verification_types (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_physical_verification_types_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS physical_verification_sub_categories (
  id CHAR(36) NOT NULL PRIMARY KEY,
  verification_type_id CHAR(36) NOT NULL,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_physical_sub_cat_type_name (verification_type_id, name),
  KEY idx_physical_sub_cat_type (verification_type_id),
  CONSTRAINT fk_physical_sub_cat_type
    FOREIGN KEY (verification_type_id)
    REFERENCES physical_verification_types (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS physical_products (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_physical_products_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seed verification types (fixed IDs for sub-category FKs)
INSERT IGNORE INTO physical_verification_types (id, name, is_active) VALUES
  ('a1000001-0001-4000-8000-000000000001', 'PD (Personal discussion)', 1),
  ('a1000001-0001-4000-8000-000000000002', 'FI (First Instant)', 1),
  ('a1000001-0001-4000-8000-000000000003', 'RCU (Risk Containment Unit)', 1),
  ('a1000001-0001-4000-8000-000000000004', 'Investigation', 1),
  ('a1000001-0001-4000-8000-000000000005', 'Mystery Call', 1),
  ('a1000001-0001-4000-8000-000000000006', 'Mystery Shopping', 1),
  ('a1000001-0001-4000-8000-000000000007', 'Complaint', 1),
  ('a1000001-0001-4000-8000-000000000008', 'Multiselection', 1);

INSERT IGNORE INTO physical_verification_sub_categories (id, verification_type_id, name, is_active) VALUES
  (UUID(), 'a1000001-0001-4000-8000-000000000001', 'Residence PD', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000001', 'Office PD', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000001', 'Both PD', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000002', 'Salaried', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000002', 'Business', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000002', 'Professional', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000003', 'Document RCU', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000003', 'Field RCU', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000003', 'Trigger RCU', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000004', 'Fraud Investigation', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000004', 'Background Check', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000004', 'Asset Verification', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000005', 'Branch Call', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000005', 'Customer Care', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000005', 'Field Agent Call', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000006', 'Branch Visit', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000006', 'Service Quality', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000006', 'Staff Behaviour', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000007', 'Service Complaint', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000007', 'Staff Complaint', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000007', 'Process Complaint', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000008', 'Combined Selection', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000008', 'Multiple Locations', 1),
  (UUID(), 'a1000001-0001-4000-8000-000000000008', 'Mixed Verification', 1);

INSERT IGNORE INTO physical_products (id, name, is_active) VALUES
  (UUID(), 'Home Loan', 1),
  (UUID(), 'Personal Loan', 1),
  (UUID(), 'Business Loan', 1),
  (UUID(), 'Auto Loan', 1),
  (UUID(), 'Two Wheeler Loan', 1),
  (UUID(), 'Credit Card', 1),
  (UUID(), 'LAP', 1),
  (UUID(), 'Education Loan', 1),
  (UUID(), 'Gold Loan', 1),
  (UUID(), 'Working Capital', 1);
