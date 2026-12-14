/**
 * Clear DB data but KEEP:
 *   - Portal List      (portal_categories, portals)
 *   - RCU Triggers     (rcu_categories, rcu_document_types, rcu_triggers)
 *   - Forensics        (forensic_checks)
 *   - AI Tools         (no DB table — frontend static)
 *   - app_modules
 *   - SUPER_ADMIN users
 *
 * Run from backend root:
 *   npm run db:clean:keep-masters
 */

import { resolve } from 'path';
import * as dotenv from 'dotenv';

dotenv.config({ path: resolve(__dirname, '../.env') });

import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

/** Tables that must NOT be cleared. */
const KEEP_TABLES = new Set([
  'portal_categories',
  'portals',
  'rcu_categories',
  'rcu_document_types',
  'rcu_triggers',
  'forensic_checks',
  'app_modules',
  // TypeORM / infra
  'migrations',
]);

/** Preferred delete order (children before parents). Unknown tables still cleared later. */
const DELETE_ORDER = [
  'physical_verification_mis',
  'physical_verification_calls',
  'physical_verification_visits',
  'physical_logs',
  'physical_verifications',
  'physical_form_templates',
  'digital_verifications',
  'ocr_verifications',
  'verification_requests',
  'field_agent_withdrawal_requests',
  'field_agent_wallet_transactions',
  'field_agent_wallets',
  'field_agent_payout_settings',
  'field_agent_attendance',
  'field_assistant_addresses',
  'field_assistant_bank_accounts',
  'field_assistant_education_details',
  'field_assistant_emergency_contacts',
  'field_assistant_family_members',
  'field_assistant_identifications',
  'field_assistant_previous_employments',
  'field_assistants',
  'field_assistant_id_sequences',
  'training_exam_attempts',
  'training_certificates',
  'training_completion_history',
  'user_trainings',
  'training_questions',
  'trainings',
  'client_billing_configs',
  'billing_rate_configs',
  'billing_taxes',
  'job_applications',
  'hiring_positions',
  'user_notifications',
  'audit_logs',
  'physical_products',
  'physical_verification_sub_categories',
  'physical_verification_types',
  'departments',
  'designations',
  'super_admin_settings',
  'role_permissions',
  'roles',
  'clients',
];

async function tableExists(ds: DataSource, name: string): Promise<boolean> {
  const rows: Array<{ c: number }> = await ds.query(
    `SELECT COUNT(*) AS c
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [name],
  );
  return Number(rows[0]?.c ?? 0) > 0;
}

async function countRows(ds: DataSource, sql: string): Promise<number> {
  const rows: Array<{ c: number | string }> = await ds.query(sql);
  return Number(rows[0]?.c ?? 0);
}

async function run() {
  const database = process.env.DB_NAME || 'swarajya_finance';
  const host = process.env.DB_HOST || 'localhost';

  const ds = new DataSource({
    type: (process.env.DB_TYPE as 'mysql') || 'mysql',
    connectorPackage: 'mysql2',
    host,
    port: parseInt(process.env.DB_PORT || '3306', 10),
    username: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    logging: false,
    multipleStatements: true,
    ssl:
      process.env.DB_SSL === 'false'
        ? undefined
        : { rejectUnauthorized: false },
  } as any);

  try {
    await ds.initialize();
    console.log(`Connected to ${database} @ ${host}`);
    console.log('KEEP: portals, rcu_*, forensic_checks, app_modules, SUPER_ADMIN users');
    console.log('AI Tools: no DB table (frontend static) — nothing to clear\n');

    const objects: Array<Record<string, string>> = await ds.query(
      `SELECT TABLE_NAME AS name
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`,
    );

    const existing = new Set(
      objects
        .map((r) => r.name ?? r.NAME ?? r.TABLE_NAME)
        .filter(Boolean)
        .map(String),
    );

    await ds.query('SET FOREIGN_KEY_CHECKS = 0');

    const cleared: string[] = [];

    for (const table of DELETE_ORDER) {
      if (!existing.has(table) || KEEP_TABLES.has(table)) continue;
      await ds.query(`DELETE FROM \`${table}\``);
      cleared.push(table);
      console.log(`Cleared  ${table}`);
    }

    // Any other non-keep tables not listed above
    for (const table of existing) {
      if (KEEP_TABLES.has(table) || cleared.includes(table) || table === 'users') {
        continue;
      }
      await ds.query(`DELETE FROM \`${table}\``);
      cleared.push(table);
      console.log(`Cleared  ${table}`);
    }

    // Users: keep SUPER_ADMIN only
    if (await tableExists(ds, 'users')) {
      const result = await ds.query(
        `DELETE FROM \`users\` WHERE \`role\` <> 'SUPER_ADMIN'`,
      );
      const affected = result?.affectedRows ?? result?.[0]?.affectedRows ?? '?';
      console.log(`Cleared  users (non SUPER_ADMIN) — removed ~${affected}`);

      await ds.query(
        `UPDATE \`users\`
         SET client_id = NULL,
             custom_role_id = NULL,
             reset_token = NULL,
             reset_token_expiry = NULL
         WHERE role = 'SUPER_ADMIN'`,
      );
    }

    await ds.query('SET FOREIGN_KEY_CHECKS = 1');

    console.log('\n--- Remaining (keep) ---');
    const checks: Array<[string, string]> = [
      ['portal_categories', 'SELECT COUNT(*) AS c FROM portal_categories'],
      ['portals', 'SELECT COUNT(*) AS c FROM portals'],
      ['rcu_categories', 'SELECT COUNT(*) AS c FROM rcu_categories'],
      ['rcu_document_types', 'SELECT COUNT(*) AS c FROM rcu_document_types'],
      ['rcu_triggers', 'SELECT COUNT(*) AS c FROM rcu_triggers'],
      ['forensic_checks', 'SELECT COUNT(*) AS c FROM forensic_checks'],
      ['app_modules', 'SELECT COUNT(*) AS c FROM app_modules'],
      [
        'SUPER_ADMIN users',
        `SELECT COUNT(*) AS c FROM users WHERE role = 'SUPER_ADMIN'`,
      ],
      ['clients (expect 0)', 'SELECT COUNT(*) AS c FROM clients'],
    ];

    for (const [label, sql] of checks) {
      const tableName = label.split(' ')[0];
      if (
        tableName !== 'SUPER_ADMIN' &&
        !(await tableExists(ds, tableName === 'clients' ? 'clients' : tableName))
      ) {
        console.log(`  ${label}: (table missing)`);
        continue;
      }
      try {
        const n = await countRows(ds, sql);
        console.log(`  ${label}: ${n}`);
      } catch {
        console.log(`  ${label}: (skipped)`);
      }
    }

    console.log(`\nDone. Cleared ${cleared.length} table(s). Re-login as SUPER_ADMIN.`);
  } catch (err) {
    console.error('DB clean (keep masters) failed:', err);
    process.exitCode = 1;
  } finally {
    if (ds.isInitialized) await ds.destroy();
  }
}

run();
