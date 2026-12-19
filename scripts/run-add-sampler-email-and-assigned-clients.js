/**
 * Adds clients.sampler_email, physical_verifications.verification_mode and
 * creates user_assigned_clients (safe to re-run).
 * Usage: node scripts/run-add-sampler-email-and-assigned-clients.js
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

async function tableExists(c, table) {
  const [rows] = await c.query(
    `SELECT 1 FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table],
  );
  return rows.length > 0;
}

/** Column definition matching the referenced PK so the FK is accepted. */
async function idColumnDef(c, table) {
  const [rows] = await c.query(
    `SELECT COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'id'`,
    [table],
  );
  if (!rows.length) throw new Error(`Table ${table}.id not found`);
  const { COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME } = rows[0];
  const charset = CHARACTER_SET_NAME ? ` CHARACTER SET ${CHARACTER_SET_NAME}` : '';
  const collate = COLLATION_NAME ? ` COLLATE ${COLLATION_NAME}` : '';
  return `${COLUMN_TYPE}${charset}${collate}`;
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
    if (await columnExists(c, 'clients', 'sampler_email')) {
      console.log('clients.sampler_email already exists - skipped.');
    } else {
      await c.query(
        'ALTER TABLE `clients` ADD COLUMN `sampler_email` VARCHAR(255) NULL AFTER `nature_of_services`',
      );
      console.log('Added clients.sampler_email.');
    }

    if (await columnExists(c, 'physical_verifications', 'verification_mode')) {
      console.log('physical_verifications.verification_mode already exists - skipped.');
    } else {
      await c.query(
        "ALTER TABLE `physical_verifications` ADD COLUMN `verification_mode` VARCHAR(30) NOT NULL DEFAULT 'FIELD_AND_DOCUMENT'",
      );
      console.log('Added physical_verifications.verification_mode.');
    }

    if (await tableExists(c, 'user_assigned_clients')) {
      console.log('user_assigned_clients already exists - skipped.');
    } else {
      const userIdDef = await idColumnDef(c, 'users');
      const clientIdDef = await idColumnDef(c, 'clients');
      await c.query(`
        CREATE TABLE user_assigned_clients (
          id char(36) NOT NULL,
          user_id ${userIdDef} NOT NULL,
          client_id ${clientIdDef} NOT NULL,
          created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (id),
          UNIQUE KEY uq_user_assigned_client_pair (user_id, client_id),
          KEY idx_uac_user_id (user_id),
          KEY idx_uac_client_id (client_id),
          CONSTRAINT fk_uac_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          CONSTRAINT fk_uac_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
        )
      `);
      console.log('Created user_assigned_clients.');
    }
  } finally {
    await c.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
