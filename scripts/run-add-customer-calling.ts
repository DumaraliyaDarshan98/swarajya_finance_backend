/**
 * Customer calling (Plivo) schema — safe to re-run.
 * Applies the AddCustomerCallingPlivo migration directly and records it in the
 * `migrations` table so `npm run migration:run` will not run it again.
 *
 * Usage:
 *   npx ts-node scripts/run-add-customer-calling.ts           # apply
 *   npx ts-node scripts/run-add-customer-calling.ts --status  # show what exists
 */
import * as path from 'path';
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';
import { AddCustomerCallingPlivo1746000000000 } from '../src/database/migrations/1746000000000-AddCustomerCallingPlivo';

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const TABLES = [
  'call_questionnaires',
  'call_questions',
  'call_question_translations',
  'call_question_options',
  'calling_configurations',
  'call_sessions',
  'call_responses',
  'call_recordings',
  'call_webhook_events',
  'calling_consents',
  'case_status_events',
];

async function main(): Promise<void> {
  const ds = new DataSource({
    type: 'mysql',
    connectorPackage: 'mysql2',
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    username: process.env.DB_USERNAME || process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || process.env.DB_NAME,
  });
  await ds.initialize();
  const qr = ds.createQueryRunner();
  try {
    console.log(`Database: ${process.env.DB_HOST || 'localhost'}/${process.env.DB_DATABASE || process.env.DB_NAME}`);
    if (process.argv.includes('--status')) {
      for (const t of TABLES) console.log(`${t}: ${(await qr.hasTable(t)) ? 'present' : 'missing'}`);
      console.log(
        `physical_verification_calls.provider: ${(await qr.hasColumn('physical_verification_calls', 'provider')) ? 'present' : 'missing'}`,
      );
      return;
    }

    const migration = new AddCustomerCallingPlivo1746000000000();
    await migration.up(qr);
    console.log('Customer calling schema is up to date.');

    if (await qr.hasTable('migrations')) {
      const rows: unknown[] = await qr.query('SELECT 1 FROM migrations WHERE name = ? LIMIT 1', [migration.name]);
      if (!rows.length) {
        await qr.query('INSERT INTO migrations (timestamp, name) VALUES (?, ?)', [1746000000000, migration.name]);
        console.log(`Recorded ${migration.name} in migrations table.`);
      }
    }
  } finally {
    await qr.release();
    await ds.destroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
