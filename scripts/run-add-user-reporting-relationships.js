/**
 * Creates user_reporting_relationships and migrates legacy FA reporting_manager UUIDs.
 * Usage: node scripts/run-add-user-reporting-relationships.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const sqlPath = path.join(
    __dirname,
    'sql',
    'add-user-reporting-relationships.sql',
  );
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || process.env.DB_NAME,
    multipleStatements: true,
  });
  try {
    await connection.query(sql);
    console.log('user_reporting_relationships ready.');
  } finally {
    await connection.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
