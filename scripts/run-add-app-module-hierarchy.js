/**
 * Apply app_modules hierarchy columns (parent_code, is_group).
 * Usage: node scripts/run-add-app-module-hierarchy.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const sqlPath = path.join(__dirname, 'sql', 'add-app-module-hierarchy.sql');
  let sql = fs.readFileSync(sqlPath, 'utf8');
  // Drop unsupported IF NOT EXISTS index line for older MySQL
  sql = sql.replace(/CREATE INDEX IF NOT EXISTS[\s\S]*?;\s*/i, '');

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
  });
  await conn.query(sql);
  const [cols] = await conn.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_modules'
       AND COLUMN_NAME IN ('parent_code','is_group')`,
  );
  console.log('Columns present:', cols.map((c) => c.COLUMN_NAME).join(', '));
  await conn.end();
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
