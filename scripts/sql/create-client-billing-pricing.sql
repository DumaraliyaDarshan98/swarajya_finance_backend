-- Tax masters + client-wise billing pricing

CREATE TABLE IF NOT EXISTS billing_taxes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  rate_percent DECIMAL(8,3) NOT NULL DEFAULT 0,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_billing_taxes_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS client_billing_configs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  client_id CHAR(36) NOT NULL,
  monthly_server_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  monthly_sms_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  petrol_cost_per_km DECIMAL(12,2) NOT NULL DEFAULT 0,
  currency VARCHAR(8) NOT NULL DEFAULT 'INR',
  taxes JSON NULL,
  verification_prices JSON NULL,
  notes VARCHAR(500) NULL,
  updated_by VARCHAR(36) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_client_billing_configs_client (client_id),
  KEY idx_client_billing_configs_client (client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO billing_taxes (id, name, rate_percent, is_active) VALUES
  (UUID(), 'GST', 18, 1),
  (UUID(), 'CGST', 9, 1),
  (UUID(), 'SGST', 9, 1);
