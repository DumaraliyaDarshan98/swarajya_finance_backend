const { randomUUID } = require('crypto');
const mysql = require('mysql2/promise');

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'swarajya_finance',
  });

  const email = 'darshandumaraliya@gmail.com';
  const [users] = await c.query(
    `SELECT id, full_name, email FROM users WHERE email = ? LIMIT 1`,
    [email],
  );
  if (!users.length) {
    console.log('User not found');
    await c.end();
    return;
  }
  const u = users[0];

  // Seed Present on first 18 Mon-Sat days of Nov 2026, Half Day on 2, leave rest absent
  const days = [];
  for (let d = 1; d <= 30; d++) {
    const date = new Date(Date.UTC(2026, 10, d));
    if (date.getUTCDay() === 0) continue;
    days.push(`2026-11-${String(d).padStart(2, '0')}`);
  }

  let present = 0;
  let half = 0;
  for (let i = 0; i < days.length; i++) {
    const date = days[i];
    let status = 'Absent';
    if (i < 18) {
      status = 'Present';
      present++;
    } else if (i < 20) {
      status = 'Half Day';
      half++;
    } else {
      continue; // leave as no-record LOP
    }

    const id = randomUUID();
    const checkIn = `${date} 09:30:00`;
    const checkOut =
      status === 'Half Day' ? `${date} 13:00:00` : `${date} 18:30:00`;
    await c.query(
      `INSERT INTO internal_user_attendance
        (id, user_id, user_name, user_email, attendance_date, check_in_at, check_out_at, status,
         check_in_source, check_out_source, check_out_reason, reminder_9pm_due, still_working_confirmed,
         is_overnight_session, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', 'MANUAL', 'MANUAL', 0, 0, 0, NOW(6), NOW(6))
       ON DUPLICATE KEY UPDATE status = VALUES(status), check_out_at = VALUES(check_out_at)`,
      [id, u.id, u.full_name, u.email, date, checkIn, checkOut, status],
    );
  }

  console.log('Seeded attendance for', email, { present, half, workingCandidates: days.length });
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
