/**
 * Adds billing_rate_configs.effective_from for historical pricing.
 *   npm run fix:billing-effective-from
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

  const tables = await ds.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_rate_configs'`,
  );
  if (Number(tables[0]?.c ?? 0) === 0) {
    console.log('billing_rate_configs missing — creating base table…');
    const createSql = readFileSync(
      join(__dirname, 'sql', 'create-billing-tables.sql'),
      'utf8',
    );
    await ds.query(createSql);
  }

  const sql = readFileSync(
    join(__dirname, 'sql', 'fix-billing-effective-from.sql'),
    'utf8',
  );
  await ds.query(sql);

  const cols = await ds.query(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_rate_configs'
     ORDER BY ORDINAL_POSITION`,
  );
  console.log(
    'billing_rate_configs columns:',
    cols.map((c: { name: string }) => c.name).join(', '),
  );
  console.log('Done.');
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
