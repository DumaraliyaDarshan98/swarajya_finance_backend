/**
 * Applies wallet schema patches (reserved_balance + withdrawal table).
 *   npm run fix:wallet-schema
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

  const sqlPath = join(__dirname, 'sql', 'fix-field-agent-wallet-schema.sql');
  const sql = readFileSync(sqlPath, 'utf8');
  await ds.query(sql);

  const cols = await ds.query(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'field_agent_wallets'
     ORDER BY ORDINAL_POSITION`,
  );
  console.log(
    'field_agent_wallets columns:',
    cols.map((c: { name: string }) => c.name).join(', '),
  );
  console.log('Done.');
  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
