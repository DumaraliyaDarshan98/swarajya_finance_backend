import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Customer calling (Plivo + configurable triggers + questionnaires).
 *
 * - Additive and idempotent: safe to re-run; never modifies or deletes
 *   existing Exotel rows (new physical_verification_calls columns are
 *   nullable, `provider` defaults to 'exotel').
 * - New tables reuse the charset/collation of physical_verifications.id so
 *   the foreign keys are valid on databases with non-default collations.
 * - Seeds two global fallback configurations that reproduce the existing
 *   automatic calls (initial submission + final report).
 */
export const DEFAULT_INITIAL_SUBMISSION_CONFIG_ID = '0c9f6a2e-5b1d-4c47-9d0a-7a1e00000001';
export const DEFAULT_FINAL_REPORT_CONFIG_ID = '0c9f6a2e-5b1d-4c47-9d0a-7a1e00000002';

interface ColumnInfo {
  type: string;
  charset: string;
  collation: string;
}

export class AddCustomerCallingPlivo1746000000000 implements MigrationInterface {
  name = 'AddCustomerCallingPlivo1746000000000';

  private async columnInfo(qr: QueryRunner, table: string, column: string): Promise<ColumnInfo | null> {
    const rows: Array<{ t: string; cs: string | null; co: string | null }> = await qr.query(
      `SELECT COLUMN_TYPE AS t, CHARACTER_SET_NAME AS cs, COLLATION_NAME AS co
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    if (!rows.length) return null;
    return {
      type: rows[0].t,
      charset: rows[0].cs ?? 'utf8mb4',
      collation: rows[0].co ?? 'utf8mb4_unicode_ci',
    };
  }

  private async indexExists(qr: QueryRunner, table: string, index: string): Promise<boolean> {
    const rows: unknown[] = await qr.query(
      `SELECT 1 FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
      [table, index],
    );
    return rows.length > 0;
  }

  public async up(qr: QueryRunner): Promise<void> {
    const pvId = await this.columnInfo(qr, 'physical_verifications', 'id');
    const pvcId = await this.columnInfo(qr, 'physical_verification_calls', 'id');
    if (!pvId || !pvcId) {
      throw new Error(
        'physical_verifications / physical_verification_calls must exist before AddCustomerCallingPlivo runs',
      );
    }
    const cs = pvId.charset;
    const co = pvId.collation;
    const tableOpts = `ENGINE=InnoDB DEFAULT CHARSET=${cs} COLLATE=${co}`;
    const pvRef = `${pvId.type} CHARACTER SET ${pvId.charset} COLLATE ${pvId.collation}`;
    const pvcRef = `${pvcId.type} CHARACTER SET ${pvcId.charset} COLLATE ${pvcId.collation}`;
    const ts = `created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)`;
    const tsu = `updated_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)`;

    // ---- physical_verification_calls: becomes the per-attempt table ----
    const pvcColumns: Array<[string, string]> = [
      ['provider', `varchar(20) NOT NULL DEFAULT 'exotel'`],
      ['session_id', 'varchar(36) NULL'],
      ['attempt_number', 'int NULL'],
      ['provider_call_id', 'varchar(100) NULL'],
      ['provider_call_uuid', 'varchar(100) NULL'],
      ['raw_provider_status', 'varchar(50) NULL'],
      ['provider_error_code', 'varchar(50) NULL'],
      ['provider_error_message', 'text NULL'],
      ['hangup_cause', 'varchar(100) NULL'],
      ['answered_at', 'timestamp NULL'],
    ];
    for (const [name, def] of pvcColumns) {
      if (!(await qr.hasColumn('physical_verification_calls', name))) {
        await qr.query(`ALTER TABLE physical_verification_calls ADD COLUMN ${name} ${def}`);
      }
    }
    for (const [index, column] of [
      ['idx_pvc_session_id', 'session_id'],
      ['idx_pvc_provider_call_id', 'provider_call_id'],
      ['idx_pvc_provider_call_uuid', 'provider_call_uuid'],
    ]) {
      if (!(await this.indexExists(qr, 'physical_verification_calls', index))) {
        await qr.query(`CREATE INDEX ${index} ON physical_verification_calls (${column})`);
      }
    }

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_questionnaires (
        id varchar(36) NOT NULL,
        family_id varchar(36) NOT NULL,
        name varchar(150) NOT NULL,
        verification_type_id varchar(36) NULL,
        verification_subtype_id varchar(36) NULL,
        call_type varchar(50) NOT NULL,
        description text NULL,
        version int NOT NULL DEFAULT 1,
        publication_status varchar(20) NOT NULL DEFAULT 'DRAFT',
        is_active tinyint NOT NULL DEFAULT 1,
        default_language varchar(5) NOT NULL DEFAULT 'en',
        languages json NULL,
        messages json NULL,
        created_by varchar(36) NULL,
        published_by varchar(36) NULL,
        published_at datetime NULL,
        ${ts},
        ${tsu},
        PRIMARY KEY (id),
        UNIQUE KEY uq_cq_family_version (family_id, version),
        KEY idx_cq_family (family_id)
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_questions (
        id varchar(36) NOT NULL,
        questionnaire_id varchar(36) NOT NULL,
        question_key varchar(50) NOT NULL,
        title varchar(255) NOT NULL,
        question_order int NOT NULL DEFAULT 0,
        input_type varchar(20) NOT NULL DEFAULT 'DTMF_SINGLE',
        num_digits int NOT NULL DEFAULT 1,
        is_required tinyint NOT NULL DEFAULT 1,
        timeout_seconds int NOT NULL DEFAULT 8,
        max_attempts int NOT NULL DEFAULT 2,
        is_active tinyint NOT NULL DEFAULT 1,
        PRIMARY KEY (id),
        UNIQUE KEY uq_cqq_key (questionnaire_id, question_key),
        CONSTRAINT fk_cqq_questionnaire FOREIGN KEY (questionnaire_id)
          REFERENCES call_questionnaires(id) ON DELETE CASCADE
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_question_translations (
        id varchar(36) NOT NULL,
        question_id varchar(36) NOT NULL,
        language_code varchar(5) NOT NULL,
        spoken_text text NOT NULL,
        audio_file_path varchar(255) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_cqt_lang (question_id, language_code),
        CONSTRAINT fk_cqt_question FOREIGN KEY (question_id)
          REFERENCES call_questions(id) ON DELETE CASCADE
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_question_options (
        id varchar(36) NOT NULL,
        question_id varchar(36) NOT NULL,
        digit varchar(10) NOT NULL,
        option_label varchar(150) NOT NULL,
        answer_value varchar(100) NOT NULL,
        next_question_key varchar(50) NULL,
        is_terminal tinyint NOT NULL DEFAULT 0,
        marks_opt_out tinyint NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        UNIQUE KEY uq_cqo_digit (question_id, digit),
        CONSTRAINT fk_cqo_question FOREIGN KEY (question_id)
          REFERENCES call_questions(id) ON DELETE CASCADE
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS calling_configurations (
        id varchar(36) NOT NULL,
        name varchar(150) NOT NULL,
        verification_type_id varchar(36) NULL,
        verification_subtype_id varchar(36) NULL,
        is_global_fallback tinyint NOT NULL DEFAULT 0,
        trigger_status varchar(50) NOT NULL,
        from_statuses json NULL,
        verification_modes json NULL,
        call_type varchar(50) NOT NULL,
        questionnaire_id varchar(36) NULL,
        default_language varchar(5) NOT NULL DEFAULT 'en',
        allowed_languages json NULL,
        provider varchar(20) NULL,
        caller_id varchar(30) NULL,
        priority int NOT NULL DEFAULT 100,
        repeat_policy varchar(20) NOT NULL DEFAULT 'ONCE_PER_CASE',
        max_attempts int NOT NULL DEFAULT 3,
        retry_interval_minutes int NOT NULL DEFAULT 30,
        calling_hours_start varchar(5) NULL,
        calling_hours_end varchar(5) NULL,
        effective_from datetime NULL,
        effective_to datetime NULL,
        is_active tinyint NOT NULL DEFAULT 1,
        created_by varchar(36) NULL,
        updated_by varchar(36) NULL,
        ${ts},
        ${tsu},
        PRIMARY KEY (id),
        KEY idx_cc_match (trigger_status, is_active),
        KEY idx_cc_type (verification_type_id, verification_subtype_id),
        CONSTRAINT fk_cc_questionnaire FOREIGN KEY (questionnaire_id)
          REFERENCES call_questionnaires(id) ON DELETE RESTRICT
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_sessions (
        id varchar(36) NOT NULL,
        physical_verification_id ${pvRef} NOT NULL,
        case_number varchar(100) NULL,
        provider varchar(20) NOT NULL,
        calling_configuration_id varchar(36) NULL,
        questionnaire_id varchar(36) NULL,
        questionnaire_version int NULL,
        questionnaire_snapshot json NULL,
        call_type varchar(50) NOT NULL,
        trigger_status varchar(50) NULL,
        previous_status varchar(50) NULL,
        verification_type_id varchar(36) NULL,
        verification_subtype_id varchar(36) NULL,
        customer_mobile varchar(20) NOT NULL,
        language varchar(5) NOT NULL DEFAULT 'en',
        language_note varchar(255) NULL,
        session_status varchar(20) NOT NULL DEFAULT 'QUEUED',
        questionnaire_status varchar(20) NOT NULL DEFAULT 'NOT_APPLICABLE',
        trigger_event_id varchar(36) NULL,
        idempotency_key varchar(64) NOT NULL,
        origin varchar(10) NOT NULL DEFAULT 'AUTO',
        initiated_by varchar(36) NULL,
        remarks text NULL,
        attempt_count int NOT NULL DEFAULT 0,
        max_attempts int NOT NULL DEFAULT 3,
        retry_interval_minutes int NOT NULL DEFAULT 30,
        next_attempt_at datetime NULL,
        locked_until datetime NULL,
        calling_hours_start varchar(5) NULL,
        calling_hours_end varchar(5) NULL,
        caller_id varchar(30) NULL,
        last_outcome varchar(30) NULL,
        failure_reason text NULL,
        legal_hold tinyint NOT NULL DEFAULT 0,
        started_at datetime NULL,
        completed_at datetime NULL,
        ${ts},
        ${tsu},
        PRIMARY KEY (id),
        UNIQUE KEY uq_cs_idempotency (idempotency_key),
        KEY idx_cs_due (session_status, next_attempt_at),
        KEY idx_cs_case (physical_verification_id),
        KEY idx_cs_config (calling_configuration_id),
        CONSTRAINT fk_cs_physical_verification FOREIGN KEY (physical_verification_id)
          REFERENCES physical_verifications(id) ON DELETE CASCADE,
        CONSTRAINT fk_cs_configuration FOREIGN KEY (calling_configuration_id)
          REFERENCES calling_configurations(id) ON DELETE RESTRICT
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_responses (
        id varchar(36) NOT NULL,
        call_session_id varchar(36) NOT NULL,
        call_attempt_id varchar(36) NOT NULL,
        question_id varchar(36) NULL,
        question_key varchar(50) NOT NULL,
        question_title varchar(255) NULL,
        try_number int NOT NULL DEFAULT 1,
        received_digit varchar(20) NULL,
        answer_value varchar(100) NULL,
        answer_label varchar(150) NULL,
        response_status varchar(20) NOT NULL,
        answered_at datetime NOT NULL,
        ${ts},
        PRIMARY KEY (id),
        UNIQUE KEY uq_cr_try (call_attempt_id, question_key, try_number),
        KEY idx_cr_session (call_session_id),
        CONSTRAINT fk_cr_session FOREIGN KEY (call_session_id)
          REFERENCES call_sessions(id) ON DELETE CASCADE
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_recordings (
        id varchar(36) NOT NULL,
        call_session_id varchar(36) NULL,
        call_attempt_id ${pvcRef} NOT NULL,
        physical_verification_id varchar(36) NOT NULL,
        provider varchar(20) NOT NULL,
        provider_recording_id varchar(100) NOT NULL,
        provider_recording_url text NOT NULL,
        duration_seconds int NULL,
        local_file_path varchar(500) NULL,
        file_format varchar(10) NULL,
        file_size bigint NULL,
        checksum varchar(64) NULL,
        download_status varchar(20) NOT NULL DEFAULT 'PENDING',
        download_attempts int NOT NULL DEFAULT 0,
        next_retry_at datetime NULL,
        last_error text NULL,
        legal_hold tinyint NOT NULL DEFAULT 0,
        downloaded_at datetime NULL,
        purged_at datetime NULL,
        ${ts},
        ${tsu},
        PRIMARY KEY (id),
        UNIQUE KEY uq_crec_provider_id (provider, provider_recording_id),
        KEY idx_crec_download (download_status, next_retry_at),
        KEY idx_crec_attempt (call_attempt_id),
        CONSTRAINT fk_crec_attempt FOREIGN KEY (call_attempt_id)
          REFERENCES physical_verification_calls(id) ON DELETE CASCADE
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS call_webhook_events (
        id varchar(36) NOT NULL,
        provider varchar(20) NOT NULL,
        event_type varchar(30) NOT NULL,
        dedupe_key varchar(191) NOT NULL,
        provider_event_id varchar(100) NULL,
        provider_call_id varchar(100) NULL,
        call_attempt_id varchar(36) NULL,
        payload json NULL,
        signature_valid tinyint NOT NULL DEFAULT 0,
        processing_status varchar(20) NOT NULL DEFAULT 'RECEIVED',
        error_message text NULL,
        response_body mediumtext NULL,
        processed_at datetime NULL,
        ${ts},
        PRIMARY KEY (id),
        UNIQUE KEY uq_cwe_dedupe (dedupe_key),
        KEY idx_cwe_call (provider_call_id)
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS calling_consents (
        id varchar(36) NOT NULL,
        mobile_number varchar(20) NOT NULL,
        consent_status varchar(20) NOT NULL,
        scope varchar(20) NOT NULL DEFAULT 'ALL',
        source varchar(30) NOT NULL,
        reason text NULL,
        recorded_by varchar(36) NULL,
        physical_verification_id varchar(36) NULL,
        ${ts},
        ${tsu},
        PRIMARY KEY (id),
        UNIQUE KEY uq_ccons_mobile_scope (mobile_number, scope)
      ) ${tableOpts}
    `);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS case_status_events (
        id varchar(36) NOT NULL,
        physical_verification_id varchar(36) NOT NULL,
        case_number varchar(100) NULL,
        previous_status varchar(50) NULL,
        new_status varchar(50) NOT NULL,
        source varchar(30) NOT NULL,
        dedupe_key varchar(191) NOT NULL,
        verification_type_id varchar(36) NULL,
        verification_subtype_id varchar(36) NULL,
        payload json NULL,
        triggered_by varchar(36) NULL,
        occurred_at datetime NOT NULL,
        processing_status varchar(20) NOT NULL DEFAULT 'PENDING',
        processing_attempts int NOT NULL DEFAULT 0,
        locked_until datetime NULL,
        result json NULL,
        error_message text NULL,
        processed_at datetime NULL,
        ${ts},
        PRIMARY KEY (id),
        UNIQUE KEY uq_cse_dedupe (dedupe_key),
        KEY idx_cse_pending (processing_status, occurred_at),
        KEY idx_cse_case (physical_verification_id)
      ) ${tableOpts}
    `);

    // Defaults that reproduce the pre-existing automatic calls. INSERT IGNORE keeps edits made by admins.
    await qr.query(
      `INSERT IGNORE INTO calling_configurations
        (id, name, verification_type_id, verification_subtype_id, is_global_fallback, trigger_status,
         from_statuses, verification_modes, call_type, questionnaire_id, default_language, allowed_languages,
         provider, caller_id, priority, repeat_policy, max_attempts, retry_interval_minutes, is_active)
       VALUES
        (?, 'Default – Initial submission call', NULL, NULL, 1, 'IN_PROGRESS',
         '["DRAFT","ON_HOLD","IN_PROGRESS"]', '["FIELD","FIELD_AND_DOCUMENT"]', 'INITIAL_SUBMISSION', NULL, 'en', '["en"]',
         NULL, NULL, 0, 'ONCE_PER_CASE', 3, 30, 1),
        (?, 'Default – Final report call', NULL, NULL, 1, 'REPORT_GENERATED',
         NULL, NULL, 'FINAL_REPORT', NULL, 'en', '["en"]',
         NULL, NULL, 0, 'ONCE_PER_CASE', 3, 30, 1)`,
      [DEFAULT_INITIAL_SUBMISSION_CONFIG_ID, DEFAULT_FINAL_REPORT_CONFIG_ID],
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    for (const table of [
      'case_status_events',
      'calling_consents',
      'call_webhook_events',
      'call_recordings',
      'call_responses',
      'call_sessions',
      'calling_configurations',
      'call_question_options',
      'call_question_translations',
      'call_questions',
      'call_questionnaires',
    ]) {
      await qr.query(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const index of ['idx_pvc_session_id', 'idx_pvc_provider_call_id', 'idx_pvc_provider_call_uuid']) {
      if (await this.indexExists(qr, 'physical_verification_calls', index)) {
        await qr.query(`DROP INDEX ${index} ON physical_verification_calls`);
      }
    }
    for (const column of [
      'answered_at',
      'hangup_cause',
      'provider_error_message',
      'provider_error_code',
      'raw_provider_status',
      'provider_call_uuid',
      'provider_call_id',
      'attempt_number',
      'session_id',
      'provider',
    ]) {
      if (await qr.hasColumn('physical_verification_calls', column)) {
        await qr.query(`ALTER TABLE physical_verification_calls DROP COLUMN ${column}`);
      }
    }
  }
}
