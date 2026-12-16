-- Internal User daily attendance + last activity (IST automation)

CREATE TABLE IF NOT EXISTS internal_user_attendance (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  user_name VARCHAR(255) NULL,
  user_email VARCHAR(255) NULL,
  custom_role_name VARCHAR(200) NULL,
  attendance_date DATE NOT NULL,
  check_in_at DATETIME NOT NULL,
  check_out_at DATETIME NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Present',
  check_in_source VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
  check_out_source VARCHAR(32) NULL,
  check_out_reason VARCHAR(64) NULL,
  reminder_9pm_due TINYINT(1) NOT NULL DEFAULT 0,
  reminder_9pm_sent_at DATETIME NULL,
  reminder_9pm_ack_at DATETIME NULL,
  still_working_confirmed TINYINT(1) NOT NULL DEFAULT 0,
  last_activity_at DATETIME NULL,
  is_overnight_session TINYINT(1) NOT NULL DEFAULT 0,
  continued_from_date DATE NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY UQ_iu_attendance_user_date (user_id, attendance_date),
  KEY idx_iu_attendance_user (user_id),
  KEY idx_iu_attendance_date (attendance_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'last_activity_at'
);
SET @sql := IF(
  @col = 0,
  'ALTER TABLE users ADD COLUMN last_activity_at DATETIME NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
