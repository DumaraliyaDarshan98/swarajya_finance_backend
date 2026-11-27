/**
 * Drops subscription_plans / report_customizations and related schema + app_modules rows.
 *   npm run fix:drop-subscription-report
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

async function main() {
  const ds = new DataSource({
    type: (process.env.DB_TYPE as 'mysql') ?? 'mysql',
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '3306', 10),
    username: process.env.DB_USERNAME ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'swarajya_finance',
    connectorPackage: 'mysql2',
    namingStrategy: new SnakeNamingStrategy(),
    multipleStatements: true,
  });

  await ds.initialize();
  console.log(`Connected: ${process.env.DB_NAME ?? 'swarajya_finance'}`);

  const sqlPath = join(
    __dirname,
    'sql',
    'drop-subscription-and-report-customization.sql',
  );
  const sql = readFileSync(sqlPath, 'utf8');
  await ds.query(sql);

  const modules = await ds.query(
    `SELECT code, name, sort_order FROM app_modules
     WHERE code IN ('BILLING', 'SUBSCRIPTION', 'REPORT_CUSTOMIZATION')
     ORDER BY sort_order`,
  );
  console.log('app_modules (billing / removed codes):', modules);

  const clientCols = await ds.query(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'
     AND COLUMN_NAME = 'subscription_plan_id'`,
  );
  console.log(
    'clients.subscription_plan_id present:',
    clientCols.length > 0 ? 'yes' : 'no',
  );

  console.log('Done.');
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});