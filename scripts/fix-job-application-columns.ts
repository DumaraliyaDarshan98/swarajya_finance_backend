/**
 * Adds hiring profile columns to job_applications if missing.
 *   npm run fix:job-application-columns
 */
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

const COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'designation', ddl: 'varchar(150) NULL' },
  { name: 'department', ddl: 'varchar(150) NULL' },
  { name: 'location', ddl: 'varchar(150) NULL' },
  { name: 'city', ddl: 'varchar(100) NULL' },
  { name: 'state', ddl: 'varchar(100) NULL' },
  { name: 'pincode', ddl: 'varchar(12) NULL' },
  { name: 'full_address', ddl: 'text NULL' },
  { name: 'application_number', ddl: 'varchar(6) NULL' },
];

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

  for (const col of COLUMNS) {
    const rows = await ds.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'job_applications'
         AND COLUMN_NAME = ?`,
      [col.name],
    );
    if (Number(rows[0]?.c ?? 0) > 0) {
      console.log(`OK  job_applications.${col.name} already exists`);
      continue;
    }
    await ds.query(
      `ALTER TABLE job_applications ADD COLUMN \`${col.name}\` ${col.ddl}`,
    );
    console.log(`ADD job_applications.${col.name}`);
  }

  // Backfill unique 6-digit application numbers for existing rows.
  const missing = await ds.query(
    `SELECT id FROM job_applications
     WHERE application_number IS NULL OR application_number = ''`,
  );
  const used = new Set<string>(
    (
      await ds.query(
        `SELECT application_number AS n FROM job_applications
         WHERE application_number IS NOT NULL AND application_number <> ''`,
      )
    ).map((r: { n: string }) => String(r.n)),
  );
  for (const row of missing as Array<{ id: string }>) {
    let code = '';
    for (let i = 0; i < 40; i++) {
      const candidate = String(Math.floor(100000 + Math.random() * 900000));
      if (!used.has(candidate)) {
        code = candidate;
        used.add(candidate);
        break;
      }
    }
    if (!code) {
      throw new Error(`Could not allocate application_number for ${row.id}`);
    }
    await ds.query(
      `UPDATE job_applications SET application_number = ? WHERE id = ?`,
      [code, row.id],
    );
    console.log(`SET application_number=${code} for ${row.id}`);
  }

  // Enforce uniqueness once values exist.
  const idxRows = await ds.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'job_applications'
       AND INDEX_NAME = 'IDX_job_applications_application_number'`,
  );
  if (Number(idxRows[0]?.c ?? 0) === 0) {
    await ds.query(
      `ALTER TABLE job_applications
         MODIFY COLUMN application_number varchar(6) NOT NULL,
         ADD UNIQUE INDEX IDX_job_applications_application_number (application_number)`,
    );
    console.log('ADD UNIQUE INDEX IDX_job_applications_application_number');
  }

  await ds.destroy();
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
