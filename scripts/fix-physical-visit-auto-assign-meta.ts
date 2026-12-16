/**
 * Adds physical_verification_visits.auto_assign_meta for decline retry tracking.
 *   npm run fix:physical-visit-auto-assign
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';

async function main() {
  const ds = new DataSource({
    type: (process.env.DB_TYPE as 'mysql') ?? 'mysql',
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '3306', 10),
    username: process.env.DB_USERNAME ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'swarajya_finance',
    connectorPackage: 'mysql2',
    multipleStatements: true,
  });

  await ds.initialize();
  console.log(`Connected: ${process.env.DB_NAME}`);

  const sql = readFileSync(
    join(__dirname, 'sql', 'fix-physical-visit-auto-assign-meta.sql'),
    'utf8',
  );
  await ds.query(sql);

  const cols = await ds.query(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_visits'
       AND COLUMN_NAME = 'auto_assign_meta'`,
  );
  console.log(
    cols.length
      ? 'auto_assign_meta column ready'
      : 'WARNING: auto_assign_meta column missing',
  );
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
