const mysql = require('mysql2/promise');

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
  });

  const [users] = await c.query(
    `SELECT id, email, role, is_active, full_name,
            salary_structure IS NOT NULL AS has_salary
     FROM users
     WHERE role IN ('INTERNAL_USER','SUPER_ADMIN','CLIENT_ADMIN','CLIENT_USER','FIELD_AGENT')
     ORDER BY role, email
     LIMIT 50`,
  );
  console.log('USERS:', JSON.stringify(users, null, 2));

  const [iu] = await c.query(
    `SELECT id, email, full_name, salary_structure
     FROM users
     WHERE role = 'INTERNAL_USER' AND is_active = 1
     LIMIT 5`,
  );
  console.log('ACTIVE_IU:', JSON.stringify(iu, null, 2));

  // Seed salary on first active IU if missing / zero
  if (iu.length) {
    const u = iu[0];
    let structure = u.salary_structure;
    if (typeof structure === 'string') {
      try {
        structure = JSON.parse(structure);
      } catch {
        structure = null;
      }
    }
    const amount =
      Number(structure?.netSalary) ||
      Number(structure?.monthlyCtc) ||
      Number(structure?.grossSalary) ||
      0;
    if (amount <= 0) {
      const seeded = {
        currency: 'INR',
        monthlyCtc: 50000,
        netSalary: 45000,
        grossSalary: 50000,
        totalDeductions: 5000,
        notes: 'QA seeded salary structure',
      };
      await c.query(`UPDATE users SET salary_structure = ? WHERE id = ?`, [
        JSON.stringify(seeded),
        u.id,
      ]);
      console.log('SEEDED_SALARY_FOR', u.email, seeded);
    } else {
      console.log('IU_ALREADY_HAS_SALARY', u.email, amount);
    }
  } else {
    console.log('NO_ACTIVE_INTERNAL_USER');
  }

  const [fa] = await c.query(
    `SELECT id, full_name, status, user_id, salary_structure
     FROM field_assistants
     WHERE status = 'Active'
     LIMIT 5`,
  );
  console.log('ACTIVE_FA:', JSON.stringify(fa, null, 2));
  if (fa.length && fa[0].user_id) {
    let structure = fa[0].salary_structure;
    if (typeof structure === 'string') {
      try {
        structure = JSON.parse(structure);
      } catch {
        structure = null;
      }
    }
    const amount =
      Number(structure?.netSalary) ||
      Number(structure?.monthlyCtc) ||
      Number(structure?.grossSalary) ||
      0;
    if (amount <= 0) {
      const seeded = {
        currency: 'INR',
        monthlyCtc: 18000,
        netSalary: 16200,
        grossSalary: 18000,
        notes: 'QA seeded FA salary',
      };
      await c.query(
        `UPDATE field_assistants SET salary_structure = ? WHERE id = ?`,
        [JSON.stringify(seeded), fa[0].id],
      );
      console.log('SEEDED_FA_SALARY', fa[0].full_name, seeded);
    }
  }

  const [pay] = await c.query(`SELECT COUNT(*) AS c FROM employee_salary_payables`);
  console.log('PAYABLE_COUNT', pay[0].c);

  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
