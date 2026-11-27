/**
 * Creates payout settings + petrol wallet columns.
 *   npm run fix:payout-settings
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
    join(__dirname, 'sql', 'fix-field-agent-payout-settings.sql'),
    'utf8',
  );
  await ds.query(sql);
  console.log('Field agent payout settings + petrol columns ready.');
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
