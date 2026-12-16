-- Leave requests for Internal Users + attendance status support for Leave.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS employee_leave_requests (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  user_name VARCHAR(255) NULL,
  leave_type VARCHAR(20) NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  is_half_day TINYINT(1) NOT NULL DEFAULT 0,
  day_count DECIMAL(8,2) NOT NULL DEFAULT 1,
  reason TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  reviewed_by_user_id CHAR(36) NULL,
  reviewed_at DATETIME NULL,
  review_note VARCHAR(500) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY IDX_leave_req_user (user_id),
  KEY IDX_leave_req_status (status),
  KEY IDX_leave_req_dates (from_date, to_date)
);

-- Optional leave meta on attendance rows (Leave / Unpaid Leave / half-day)
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'internal_user_attendance'
    AND COLUMN_NAME = 'leave_request_id'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE internal_user_attendance ADD COLUMN leave_request_id CHAR(36) NULL AFTER status',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
