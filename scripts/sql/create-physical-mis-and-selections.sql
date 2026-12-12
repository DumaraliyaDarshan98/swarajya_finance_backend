-- Physical verification multi type/sub selections + MIS accept/reject for billing

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'physical_verifications'
    AND COLUMN_NAME = 'verification_selections'
);
SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE physical_verifications ADD COLUMN verification_selections JSON NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS physical_verification_mis (
  id CHAR(36) NOT NULL PRIMARY KEY,
  client_id CHAR(36) NOT NULL,
  physical_verification_id CHAR(36) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  billing_preview JSON NULL,
  reject_reason TEXT NULL,
  decided_by_user_id CHAR(36) NULL,
  decided_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_pvm_physical (physical_verification_id),
  KEY idx_pvm_client_status (client_id, status),
  KEY idx_pvm_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
