const mysql = require('mysql2/promise');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '72.61.246.66',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'swarajya_user',
    password: process.env.DB_PASSWORD || 'Swarajya@123',
    database: process.env.DB_NAME || 'swarajya_finance',
  });

  const [rows] = await connection.query(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'users'
       AND COLUMN_NAME = 'salary_structure'`,
  );

  if (Number(rows[0].cnt) === 0) {
    await connection.query(
      'ALTER TABLE `users` ADD COLUMN `salary_structure` JSON NULL AFTER `additional_cert_url`',
    );
    console.log('Added users.salary_structure');
  } else {
    console.log('users.salary_structure already exists');
  }

  await connection.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
