/**
 * Adds clients.is_active for organization activate/deactivate.
 *   npx ts-node -r tsconfig-paths/register scripts/fix-client-is-active.ts
 */
import 'dotenv/config';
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
  });

  await ds.initialize();
  console.log(`Connected: ${process.env.DB_NAME}`);

  const cols = await ds.query(`
    SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'
      AND COLUMN_NAME = 'is_active'
  `);

  if (!(cols as Array<{ name: string }>).length) {
    await ds.query(
      'ALTER TABLE `clients` ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1',
    );
    console.log('Added clients.is_active');
  } else {
    console.log('clients.is_active already exists');
  }

  await ds.destroy();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
