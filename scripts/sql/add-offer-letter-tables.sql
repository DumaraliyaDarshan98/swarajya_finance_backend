-- Offer Letter (role-wise) for Internal Users
-- Safe to run multiple times (IF NOT EXISTS / column checks).

CREATE TABLE IF NOT EXISTS offer_letter_packs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  custom_role_id CHAR(36) NOT NULL,
  name VARCHAR(200) NOT NULL,
  version VARCHAR(32) NOT NULL DEFAULT '1.0',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_offer_letter_packs_role (custom_role_id),
  CONSTRAINT fk_offer_letter_packs_role
    FOREIGN KEY (custom_role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS offer_letter_steps (
  id CHAR(36) NOT NULL PRIMARY KEY,
  pack_id CHAR(36) NOT NULL,
  step_key VARCHAR(64) NOT NULL,
  title VARCHAR(200) NOT NULL,
  icon VARCHAR(64) NOT NULL DEFAULT 'bi-file-earmark-text',
  sort_order INT NOT NULL DEFAULT 0,
  content_template LONGTEXT NOT NULL,
  is_required TINYINT(1) NOT NULL DEFAULT 1,
  meta_json JSON NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY idx_offer_letter_steps_pack (pack_id),
  CONSTRAINT fk_offer_letter_steps_pack
    FOREIGN KEY (pack_id) REFERENCES offer_letter_packs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Acceptance flags on users (existing internal users marked accepted so popup does not surprise them)
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users'
    AND COLUMN_NAME = 'is_accept_offer_letter'
);
SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE users
     ADD COLUMN is_accept_offer_letter TINYINT(1) NOT NULL DEFAULT 0,
     ADD COLUMN offer_accepted_at DATETIME NULL,
     ADD COLUMN offer_accepted_pack_id CHAR(36) NULL,
     ADD COLUMN offer_accepted_pack_version VARCHAR(32) NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

UPDATE users
SET is_accept_offer_letter = 1
WHERE role = 'INTERNAL_USER'
  AND (is_accept_offer_letter = 0 OR is_accept_offer_letter IS NULL)
  AND created_at < NOW();
