const mysql = require('mysql2/promise');

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || '72.61.246.66',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'swarajya_user',
    password: process.env.DB_PASSWORD || 'Swarajya@123',
    database: process.env.DB_NAME || 'swarajya_finance',
    multipleStatements: true,
  });

  const [cols] = await c.query('SHOW COLUMNS FROM physical_verification_types');
  const fields = cols.map((x) => x.Field);
  console.log('columns:', fields.join(', '));

  if (fields.includes('code')) {
    try {
      await c.query(
        'ALTER TABLE physical_verification_types ADD UNIQUE KEY uq_physical_verification_types_name (name)',
      );
      console.log('added unique name key');
    } catch (e) {
      console.log('unique name key:', e.message);
    }
    try {
      await c.query(
        'ALTER TABLE physical_verification_types DROP INDEX uq_physical_verification_types_code',
      );
      console.log('dropped code unique index');
    } catch (e) {
      console.log('drop code index:', e.message);
    }
    await c.query('ALTER TABLE physical_verification_types DROP COLUMN code');
    console.log('dropped code column');
  } else {
    console.log('code column already absent');
  }

  const [after] = await c.query('SHOW COLUMNS FROM physical_verification_types');
  console.log(
    'after:',
    after.map((x) => x.Field).join(', '),
  );
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
