const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const sqlPath = path.join(__dirname, 'sql', 'add-payroll-policy-holidays-leave.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
    multipleStatements: true,
  });

  await connection.query(sql);
  console.log('Payroll policy / holidays / leave schema applied');
  await connection.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
