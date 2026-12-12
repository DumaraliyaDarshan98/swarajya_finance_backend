const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '72.61.246.66',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'swarajya_user',
    password: process.env.DB_PASSWORD || 'Swarajya@123',
    database: process.env.DB_NAME || 'swarajya_finance',
    multipleStatements: true,
  });

  const sqlPath = path.join(__dirname, 'sql', 'create-physical-mis-and-selections.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  await conn.query(sql);

  const [cols] = await conn.query(
    "SHOW COLUMNS FROM physical_verifications LIKE 'verification_selections'",
  );
  const [tables] = await conn.query("SHOW TABLES LIKE 'physical_verification_mis'");
  console.log('verification_selections column:', cols);
  console.log('physical_verification_mis table:', tables);
  await conn.end();
  console.log('Migration applied successfully');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
