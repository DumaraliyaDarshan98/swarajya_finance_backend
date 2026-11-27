-- Physical custom form templates + visit scoring columns

CREATE TABLE IF NOT EXISTS physical_form_templates (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(191) NOT NULL,
  physical_verification_type VARCHAR(50) NOT NULL,
  verification_sub_category VARCHAR(100) NOT NULL,
  sections JSON NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  auto_approve_threshold DECIMAL(5,2) NOT NULL DEFAULT 85.00,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_physical_form_type_sub (physical_verification_type, verification_sub_category)
);

SET @db := DATABASE();

SET @c1 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'physical_verification_visits' AND COLUMN_NAME = 'form_template_id'
);
SET @s1 := IF(@c1 = 0,
  'ALTER TABLE physical_verification_visits ADD COLUMN form_template_id CHAR(36) NULL',
  'SELECT 1');
PREPARE p1 FROM @s1; EXECUTE p1; DEALLOCATE PREPARE p1;

SET @c2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'physical_verification_visits' AND COLUMN_NAME = 'custom_form_answers'
);
SET @s2 := IF(@c2 = 0,
  'ALTER TABLE physical_verification_visits ADD COLUMN custom_form_answers JSON NULL',
  'SELECT 1');
PREPARE p2 FROM @s2; EXECUTE p2; DEALLOCATE PREPARE p2;

SET @c3 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'physical_verification_visits' AND COLUMN_NAME = 'form_match_percent'
);
SET @s3 := IF(@c3 = 0,
  'ALTER TABLE physical_verification_visits ADD COLUMN form_match_percent DECIMAL(5,2) NULL',
  'SELECT 1');
PREPARE p3 FROM @s3; EXECUTE p3; DEALLOCATE PREPARE p3;

SET @c4 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'physical_verification_visits' AND COLUMN_NAME = 'form_auto_approved'
);
SET @s4 := IF(@c4 = 0,
  'ALTER TABLE physical_verification_visits ADD COLUMN form_auto_approved TINYINT(1) NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE p4 FROM @s4; EXECUTE p4; DEALLOCATE PREPARE p4;
