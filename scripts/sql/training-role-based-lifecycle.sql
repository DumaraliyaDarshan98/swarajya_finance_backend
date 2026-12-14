-- Role-based training lifecycle schema updates
-- Run once against the application database when DB_SYNCHRONIZE is false.

-- Widen curriculum key columns (system role or custom role UUID)
ALTER TABLE trainings
  MODIFY COLUMN role VARCHAR(64) NOT NULL;

ALTER TABLE training_certificates
  MODIFY COLUMN role VARCHAR(64) NOT NULL;

-- Per-training certificate validity & buffer (not global)
-- Run each statement once; ignore "Duplicate column" if already applied.
ALTER TABLE trainings
  ADD COLUMN duration_days INT NOT NULL DEFAULT 365 AFTER fail_marks;
ALTER TABLE trainings
  ADD COLUMN buffer_days INT NOT NULL DEFAULT 5 AFTER duration_days;

-- Daily reminder dedupe log
CREATE TABLE IF NOT EXISTS training_notification_logs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  certificate_id CHAR(36) NOT NULL,
  notice_type VARCHAR(40) NOT NULL,
  notice_date VARCHAR(10) NOT NULL,
  days_remaining INT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_training_notice_day (user_id, certificate_id, notice_type, notice_date),
  KEY idx_training_notice_user (user_id),
  KEY idx_training_notice_cert (certificate_id)
);

-- Optional seed: default buffer days = 5
INSERT INTO super_admin_settings (id, `key`, value, description, category, status, created_at, updated_at)
SELECT UUID(), 'TRAINING_BUFFER_DAYS', '5',
       'Days after certificate expiry before modules are hard-locked',
       'TRAINING', 1, NOW(6), NOW(6)
WHERE NOT EXISTS (
  SELECT 1 FROM super_admin_settings WHERE `key` = 'TRAINING_BUFFER_DAYS'
);

-- Optional seed: empty per-role duration map
INSERT INTO super_admin_settings (id, `key`, value, description, category, status, created_at, updated_at)
SELECT UUID(), 'TRAINING_ROLE_DURATION_DAYS', '{}',
       'Per-role certificate validity days (JSON map)',
       'TRAINING', 1, NOW(6), NOW(6)
WHERE NOT EXISTS (
  SELECT 1 FROM super_admin_settings WHERE `key` = 'TRAINING_ROLE_DURATION_DAYS'
);
