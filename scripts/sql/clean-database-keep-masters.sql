-- =============================================================================
-- Swarajya Finance — clean transactional / tenant data
-- =============================================================================
-- KEEPS (do NOT clear):
--   • Portal List      → portal_categories, portals
--   • RCU Triggers     → rcu_categories, rcu_document_types, rcu_triggers
--   • Forensics        → forensic_checks
--   • AI Tools         → no DB table (static frontend data in SiteData)
--   • app_modules      → permission module catalog (required by the app)
--   • SUPER_ADMIN users → so you can still log in after cleanup
--
-- CLEARS: clients, users (except SUPER_ADMIN), roles, verifications, field
-- agents, wallets, training, billing, hiring, audit logs, settings, etc.
--
-- HOW TO RUN (MySQL):
--   mysql -h <host> -P 3306 -u <user> -p <database> < clean-database-keep-masters.sql
--
-- Or in MySQL Workbench / DBeaver: open this file and execute.
--
-- WARNING: This is destructive. Take a backup first if you may need the data.
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------------------
-- Helper: delete from table only if it exists
-- ---------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sf_safe_delete;
DELIMITER $$
CREATE PROCEDURE sf_safe_delete(IN tbl VARCHAR(128))
BEGIN
  IF EXISTS (
    SELECT 1  
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = tbl
  ) THEN
    SET @sql = CONCAT('DELETE FROM `', tbl, '`');
    PREPARE stmt FROM @sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$
DELIMITER ;

-- ---------------------------------------------------------------------------
-- 1) Child / transactional tables first (order does not matter with FK off)
-- ---------------------------------------------------------------------------

-- Physical verification
CALL sf_safe_delete('physical_verification_mis');
CALL sf_safe_delete('physical_verification_calls');
CALL sf_safe_delete('physical_verification_visits');
CALL sf_safe_delete('physical_logs');
CALL sf_safe_delete('physical_verifications');
CALL sf_safe_delete('physical_form_templates');

-- Digital / OCR / legacy verification
CALL sf_safe_delete('digital_verifications');
CALL sf_safe_delete('ocr_verifications');
CALL sf_safe_delete('verification_requests');

-- Field agent wallet / attendance
CALL sf_safe_delete('field_agent_withdrawal_requests');
CALL sf_safe_delete('field_agent_wallet_transactions');
CALL sf_safe_delete('field_agent_wallets');
CALL sf_safe_delete('field_agent_payout_settings');
CALL sf_safe_delete('field_agent_attendance');

-- Field assistants (nested detail tables)
CALL sf_safe_delete('field_assistant_addresses');
CALL sf_safe_delete('field_assistant_bank_accounts');
CALL sf_safe_delete('field_assistant_education_details');
CALL sf_safe_delete('field_assistant_emergency_contacts');
CALL sf_safe_delete('field_assistant_family_members');
CALL sf_safe_delete('field_assistant_identifications');
CALL sf_safe_delete('field_assistant_previous_employments');
CALL sf_safe_delete('field_assistants');
CALL sf_safe_delete('field_assistant_id_sequences');

-- Training
CALL sf_safe_delete('training_exam_attempts');
CALL sf_safe_delete('training_certificates');
CALL sf_safe_delete('training_completion_history');
CALL sf_safe_delete('user_trainings');
CALL sf_safe_delete('training_questions');
CALL sf_safe_delete('trainings');

-- Billing
CALL sf_safe_delete('client_billing_configs');
CALL sf_safe_delete('billing_rate_configs');
CALL sf_safe_delete('billing_taxes');

-- Hiring / careers
CALL sf_safe_delete('job_applications');
CALL sf_safe_delete('hiring_positions');

-- Notifications / audit
CALL sf_safe_delete('user_notifications');
CALL sf_safe_delete('audit_logs');

-- Physical masters (cleared — not in keep list)
CALL sf_safe_delete('physical_products');
CALL sf_safe_delete('physical_verification_sub_categories');
CALL sf_safe_delete('physical_verification_types');

-- Org masters
CALL sf_safe_delete('departments');
CALL sf_safe_delete('designations');

-- Platform settings (non-master)
CALL sf_safe_delete('super_admin_settings');

-- Roles / permissions (custom roles only; app_modules kept)
CALL sf_safe_delete('role_permissions');
CALL sf_safe_delete('roles');

-- Clients
CALL sf_safe_delete('clients');

-- Users: keep SUPER_ADMIN only
DELETE FROM `users` WHERE `role` <> 'SUPER_ADMIN';

-- Clear FK links on remaining SUPER_ADMIN rows
UPDATE `users`
SET
  `client_id` = NULL,
  `custom_role_id` = NULL,
  `reset_token` = NULL,
  `reset_token_expiry` = NULL
WHERE `role` = 'SUPER_ADMIN';

-- ---------------------------------------------------------------------------
-- 2) Cleanup helper
-- ---------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sf_safe_delete;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------------
-- 3) Verification counts (optional sanity check)
-- ---------------------------------------------------------------------------
SELECT 'KEEP portal_categories' AS label, COUNT(*) AS rows_left FROM portal_categories
UNION ALL SELECT 'KEEP portals', COUNT(*) FROM portals
UNION ALL SELECT 'KEEP rcu_categories', COUNT(*) FROM rcu_categories
UNION ALL SELECT 'KEEP rcu_document_types', COUNT(*) FROM rcu_document_types
UNION ALL SELECT 'KEEP rcu_triggers', COUNT(*) FROM rcu_triggers
UNION ALL SELECT 'KEEP forensic_checks', COUNT(*) FROM forensic_checks
UNION ALL SELECT 'KEEP app_modules', COUNT(*) FROM app_modules
UNION ALL SELECT 'KEEP SUPER_ADMIN users', COUNT(*) FROM users WHERE role = 'SUPER_ADMIN'
UNION ALL SELECT 'CLEARED clients (expect 0)', COUNT(*) FROM clients
UNION ALL SELECT 'CLEARED non-super users (expect 0)', COUNT(*) FROM users WHERE role <> 'SUPER_ADMIN';

-- Done.
-- After running: restart backend. Re-login as SUPER_ADMIN.
-- Role modules will re-seed on app boot if empty. Physical masters / trainings
-- must be re-created as needed.
