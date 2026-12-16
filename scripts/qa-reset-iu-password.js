const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');

async function main() {
  const email = process.argv[2] || 'darshandumaraliya@gmail.com';
  const password = process.argv[3] || 'Test@123';
  const hash = await bcrypt.hash(password, 10);
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
  });
  const [r] = await c.query(
    `UPDATE users SET password = ? WHERE email = ? AND role = 'INTERNAL_USER'`,
    [hash, email],
  );
  console.log('Updated', r.affectedRows, 'user(s)', email);
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
