/**
 * Physical verification workflow columns (safe to re-run):
 *  - physical_verifications: created_by_user_id, submitted_at, final status + reviewer, (client_id, status) index
 *  - field_agent_attendance: check_out_source, last known location
 *  - user_notifications: dedupe_key (unique per user)
 * Backfills created_by_user_id / submitted_at from physical_logs.
 * Usage: node scripts/run-add-physical-workflow-columns.js
 */
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function columnExists(c, table, column) {
  const [rows] = await c.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  return rows.length > 0;
}

async function indexExists(c, table, index) {
  const [rows] = await c.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, index],
  );
  return rows.length > 0;
}

async function addColumn(c, table, column, definition) {
  if (await columnExists(c, table, column)) {
    console.log(`${table}.${column} already exists - skipped.`);
    return;
  }
  await c.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  console.log(`Added ${table}.${column}.`);
}

async function addIndex(c, table, index, definition) {
  if (await indexExists(c, table, index)) {
    console.log(`${table}.${index} already exists - skipped.`);
    return;
  }
  await c.query(`ALTER TABLE \`${table}\` ADD ${definition}`);
  console.log(`Added ${table}.${index}.`);
}

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || process.env.DB_NAME,
  });

  try {
    const pv = 'physical_verifications';
    await addColumn(c, pv, 'created_by_user_id', 'VARCHAR(36) NULL');
    await addColumn(c, pv, 'submitted_at', 'DATETIME NULL');
    await addColumn(c, pv, 'final_status', 'VARCHAR(20) NULL');
    await addColumn(c, pv, 'final_status_remark', 'TEXT NULL');
    await addColumn(c, pv, 'final_status_by_user_id', 'VARCHAR(36) NULL');
    await addColumn(c, pv, 'final_status_by_name', 'VARCHAR(255) NULL');
    await addColumn(c, pv, 'final_status_at', 'DATETIME NULL');
    await addIndex(c, pv, 'idx_pv_created_by', 'INDEX `idx_pv_created_by` (`created_by_user_id`)');
    await addIndex(c, pv, 'idx_pv_client_status', 'INDEX `idx_pv_client_status` (`client_id`, `status`)');

    const [createdRes] = await c.query(`
      UPDATE physical_verifications pv
      JOIN (
        SELECT physical_verification_id, MIN(created_at) AS first_at
        FROM physical_logs WHERE action = 'CREATED' AND performed_by_user_id IS NOT NULL
        GROUP BY physical_verification_id
      ) f ON f.physical_verification_id = pv.id
      JOIN physical_logs l
        ON l.physical_verification_id = f.physical_verification_id
       AND l.action = 'CREATED' AND l.created_at = f.first_at
      SET pv.created_by_user_id = l.performed_by_user_id
      WHERE pv.created_by_user_id IS NULL
    `);
    console.log(`Backfilled created_by_user_id on ${createdRes.affectedRows} case(s).`);

    const [submittedRes] = await c.query(`
      UPDATE physical_verifications pv
      JOIN (
        SELECT physical_verification_id, MIN(created_at) AS first_at
        FROM physical_logs
        WHERE action = 'SUBMITTED' AND physical_verification_visit_id IS NULL
        GROUP BY physical_verification_id
      ) s ON s.physical_verification_id = pv.id
      SET pv.submitted_at = s.first_at
      WHERE pv.submitted_at IS NULL AND pv.status <> 'DRAFT'
    `);
    console.log(`Backfilled submitted_at on ${submittedRes.affectedRows} case(s).`);

    const att = 'field_agent_attendance';
    await addColumn(c, att, 'check_out_source', 'VARCHAR(20) NULL');
    await addColumn(c, att, 'last_latitude', 'DECIMAL(10,7) NULL');
    await addColumn(c, att, 'last_longitude', 'DECIMAL(10,7) NULL');
    await addColumn(c, att, 'last_location_at', 'DATETIME NULL');
    const [manualRes] = await c.query(
      `UPDATE field_agent_attendance SET check_out_source = 'MANUAL'
       WHERE check_out_at IS NOT NULL AND check_out_source IS NULL`,
    );
    console.log(`Marked ${manualRes.affectedRows} existing check-out(s) as MANUAL.`);

    const un = 'user_notifications';
    await addColumn(c, un, 'dedupe_key', 'VARCHAR(191) NULL');
    await addIndex(c, un, 'uq_user_notification_dedupe', 'UNIQUE INDEX `uq_user_notification_dedupe` (`user_id`, `dedupe_key`)');
  } finally {
    await c.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
