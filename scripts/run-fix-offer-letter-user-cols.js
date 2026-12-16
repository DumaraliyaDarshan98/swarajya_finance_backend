const mysql = require('mysql2/promise');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
    multipleStatements: true,
  });

  // User acceptance columns (required for login SELECT)
  const [col] = await connection.query(
    `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'users'
       AND COLUMN_NAME = 'is_accept_offer_letter'`,
  );
  if (Number(col[0].cnt) === 0) {
    await connection.query(`
      ALTER TABLE users
        ADD COLUMN is_accept_offer_letter TINYINT(1) NOT NULL DEFAULT 0,
        ADD COLUMN offer_accepted_at DATETIME NULL,
        ADD COLUMN offer_accepted_pack_id CHAR(36) NULL,
        ADD COLUMN offer_accepted_pack_version VARCHAR(32) NULL
    `);
    console.log('Added offer acceptance columns on users');
  } else {
    console.log('users offer acceptance columns already exist');
  }

  await connection.query(`
    UPDATE users
    SET is_accept_offer_letter = 1
    WHERE role = 'INTERNAL_USER'
      AND (is_accept_offer_letter = 0 OR is_accept_offer_letter IS NULL)
  `);

  // Offer letter tables without FK (roles.id collation/type may differ)
  await connection.query(`
    CREATE TABLE IF NOT EXISTS offer_letter_packs (
      id CHAR(36) NOT NULL PRIMARY KEY,
      custom_role_id CHAR(36) NOT NULL,
      name VARCHAR(200) NOT NULL,
      version VARCHAR(32) NOT NULL DEFAULT '1.0',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_offer_letter_packs_role (custom_role_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS offer_letter_steps (
      id CHAR(36) NOT NULL PRIMARY KEY,
      pack_id CHAR(36) NOT NULL,
      step_key VARCHAR(64) NOT NULL,
      title VARCHAR(200) NOT NULL,
      icon VARCHAR(64) NOT NULL DEFAULT 'bi-file-earmark-text',
      sort_order INT NOT NULL DEFAULT 0,
      content_template LONGTEXT NOT NULL,
      is_required TINYINT(1) NOT NULL DEFAULT 1,
      meta_json JSON NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      KEY idx_offer_letter_steps_pack (pack_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  console.log('Offer letter packs/steps tables ready (no FK)');
  await connection.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
