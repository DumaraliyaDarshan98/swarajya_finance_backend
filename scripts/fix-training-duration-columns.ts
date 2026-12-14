/**
 * Adds per-training duration_days / buffer_days (and related role-based training schema).
 *   npx ts-node -r tsconfig-paths/register scripts/fix-training-duration-columns.ts
 */
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

async function columnExists(
  ds: DataSource,
  table: string,
  column: string,
): Promise<boolean> {
  const rows = await ds.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [table, column],
  );
  return Number(rows[0]?.c ?? 0) > 0;
}

async function tableExists(ds: DataSource, table: string): Promise<boolean> {
  const rows = await ds.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?`,
    [table],
  );
  return Number(rows[0]?.c ?? 0) > 0;
}

async function main() {
  const ds = new DataSource({
    type: (process.env.DB_TYPE as any) ?? 'mysql',
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '3306', 10),
    username: process.env.DB_USERNAME ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'swarajya_finance',
    connectorPackage: 'mysql2',
    namingStrategy: new SnakeNamingStrategy(),
  });

  await ds.initialize();
  console.log(`Connected to ${process.env.DB_NAME ?? 'swarajya_finance'}`);

  // Widen role columns for custom role UUIDs
  try {
    await ds.query(
      `ALTER TABLE trainings MODIFY COLUMN role VARCHAR(64) NOT NULL`,
    );
    console.log('OK  trainings.role → VARCHAR(64)');
  } catch (e: any) {
    console.log('SKIP trainings.role:', e?.message || e);
  }

  try {
    await ds.query(
      `ALTER TABLE training_certificates MODIFY COLUMN role VARCHAR(64) NOT NULL`,
    );
    console.log('OK  training_certificates.role → VARCHAR(64)');
  } catch (e: any) {
    console.log('SKIP training_certificates.role:', e?.message || e);
  }

  if (!(await columnExists(ds, 'trainings', 'duration_days'))) {
    await ds.query(
      `ALTER TABLE trainings ADD COLUMN duration_days INT NOT NULL DEFAULT 365 AFTER fail_marks`,
    );
    console.log('ADD trainings.duration_days');
  } else {
    console.log('OK  trainings.duration_days already exists');
  }

  if (!(await columnExists(ds, 'trainings', 'buffer_days'))) {
    await ds.query(
      `ALTER TABLE trainings ADD COLUMN buffer_days INT NOT NULL DEFAULT 5 AFTER duration_days`,
    );
    console.log('ADD trainings.buffer_days');
  } else {
    console.log('OK  trainings.buffer_days already exists');
  }

  if (!(await tableExists(ds, 'training_notification_logs'))) {
    await ds.query(`
      CREATE TABLE training_notification_logs (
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
      )
    `);
    console.log('ADD training_notification_logs');
  } else {
    console.log('OK  training_notification_logs already exists');
  }

  await ds.destroy();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
