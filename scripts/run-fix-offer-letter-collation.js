const mysql = require('mysql2/promise');

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
  });

  // Match roles.id collation used across hiring/masters fixes
  await c.query(
    `ALTER TABLE offer_letter_packs
       CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  await c.query(
    `ALTER TABLE offer_letter_steps
       CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  console.log('Offer letter tables converted to utf8mb4_unicode_ci');
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
