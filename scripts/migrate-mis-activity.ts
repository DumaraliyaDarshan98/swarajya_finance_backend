/**
 * Adds `physical_verification_mis.activity` (MIS comments / approval history) without
 * running the full migration chain. Safe to run more than once.
 *
 *   npm run migrate:mis-activity
 */
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { AddPhysicalMisActivity1746100000000 } from '../src/database/migrations/1746100000000-AddPhysicalMisActivity';

dotenv.config();

const MIGRATION = new AddPhysicalMisActivity1746100000000();
const MIGRATION_TS = 1746100000000;

async function main() {
  const ds = new DataSource({
    type: 'mysql',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    username: process.env.DB_USERNAME ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'swarajya_finance',
    connectorPackage: 'mysql2',
    synchronize: false,
    entities: [],
  });
  await ds.initialize();
  const qr = ds.createQueryRunner();
  try {
    const table = await qr.query(
      `SELECT 1 FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_mis'`,
    );
    if (!table.length) {
      throw new Error('Table physical_verification_mis does not exist in this database');
    }

    await MIGRATION.up(qr);
    console.log('✔ Column physical_verification_mis.activity is present');

    const migTable = await qr.query(
      `SELECT 1 FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'migrations'`,
    );
    if (migTable.length) {
      const done = await qr.query(`SELECT id FROM migrations WHERE name = ?`, [MIGRATION.name]);
      if (!done.length) {
        await qr.query(`INSERT INTO migrations (timestamp, name) VALUES (?, ?)`, [
          MIGRATION_TS,
          MIGRATION.name,
        ]);
        console.log(`✔ Recorded ${MIGRATION.name} in the migrations table`);
      }
    }

    const cols: Array<{ COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string }> =
      await qr.query(
        `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_mis'
         ORDER BY ORDINAL_POSITION`,
      );
    console.log('\nphysical_verification_mis columns:');
    console.table(cols);
  } finally {
    await qr.release();
    await ds.destroy();
  }
}

main().catch((err) => {
  console.error('✖ MIS activity migration failed:', err?.message ?? err);
  process.exit(1);
});
