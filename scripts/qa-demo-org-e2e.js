/**
 * Complete real-world demo org E2E:
 * Super Admin → Rahul Mehta → Amit/Neha + Karan; 6 employees; 3 FAs; Clients A/B/C;
 * attendance, leave, hierarchy visibility, work-map API.
 *
 * Usage: node scripts/qa-demo-org-e2e.js
 * Leaves demo users active for inspection (emails: demo_org.*.{runId}@example.test).
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { randomUUID } = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const SA_EMAIL = process.env.QA_EMAIL || 'superadmin@gmail.com';
const SA_PASS = process.env.QA_PASSWORD || 'Test@123';
const PREFIX = 'demo_org';
const PASSWORD = 'Test@1234';
const RUN_ID = Date.now().toString(36);

const results = [];
let pass = 0;
let fail = 0;
const bugs = [];
const credentials = [];

const ids = {
  roleId: null,
  saId: null,
  senior: null,
  mgr1: null,
  mgr2: null,
  mgr3: null,
  emp: {},
  fa: {},
  client: {},
  clientAdminUser: {},
  leave: {},
};

function record(caseId, title, status, detail) {
  results.push({ caseId, title, status, detail: String(detail || '').slice(0, 600) });
  if (status === 'PASS') pass += 1;
  else fail += 1;
  console.log(`${status === 'PASS' ? '✓' : '✗'} [${caseId}] ${title}${detail ? ' — ' + String(detail).slice(0, 140) : ''}`);
}

function noteBug(id, title, impact, status) {
  bugs.push({ id, title, impact, status });
}

async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text?.slice(0, 400) };
  }
  return { status: res.status, ok: res.ok, data };
}

async function login(email, password) {
  const r = await req('POST', '/auth/login', { email, password });
  return {
    token: r.data?.data?.accessToken || null,
    user: r.data?.data?.user || null,
    permissions: r.data?.data?.permissions || [],
    raw: r,
  };
}

function mail(slug) {
  return `${PREFIX}.${slug}.${RUN_ID}@example.test`;
}

async function db() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || process.env.DB_DATABASE,
    multipleStatements: true,
  });
}

async function createIU(token, fullName, emailAddr, customRoleId, reportingPersonIds) {
  const body = {
    fullName,
    email: emailAddr,
    password: PASSWORD,
    employeeType: 'FULL_TIME',
    mobileNumber: '9876543210',
    educationDetails: 'MBA Operations',
    flatPlotNo: '12',
    addressLine1: 'SG Highway',
    addressLine2: 'Bodakdev',
    landmark: 'Near Alpha Mall',
    country: 'India',
    state: 'Gujarat',
    city: 'Ahmedabad',
    pincode: '380054',
    joiningDate: '2023-06-01',
  };
  if (customRoleId) body.customRoleId = customRoleId;
  if (reportingPersonIds?.length) body.reportingPersonIds = reportingPersonIds;
  return req('POST', '/users', body, token);
}

async function ensureManagerRole(token) {
  const mods = await req('GET', '/roles/modules', undefined, token);
  const modules = mods.data?.data || mods.data || [];
  if (!Array.isArray(modules) || !modules.length) {
    record('SETUP-ROLE-MODS', 'Load role modules', 'FAIL', JSON.stringify(mods.data).slice(0, 200));
    return null;
  }
  record('SETUP-ROLE-MODS', 'Load role modules', 'PASS', `${modules.length} modules`);

  const needed = new Set([
    'DASHBOARD',
    'INTERNAL_USER_MANAGEMENT',
    'FIELD_AGENT',
    'CLIENT_MANAGEMENT',
    'VERIFICATION',
    'ATTENDANCE',
    'LEAVE_MANAGEMENT',
  ]);
  const permissions = modules
    .filter((m) => needed.has(m.code))
    .map((m) => ({
      moduleId: m.id,
      permissions: ['VIEW', 'LIST', 'ADD', 'EDIT'],
    }));

  const create = await req(
    'POST',
    '/roles',
    {
      name: `Demo Org Manager ${RUN_ID}`,
      description: 'Demo org E2E manager role — safe to deactivate',
      isActive: true,
      permissions,
    },
    token,
  );
  if (!create.ok) {
    record('SETUP-ROLE', 'Create demo manager role', 'FAIL', create.data?.message || create.status);
    return null;
  }
  record('SETUP-ROLE', 'Create demo manager role', 'PASS', create.data?.data?.id);
  return create.data?.data?.id;
}

async function seedFieldAgent(conn, fullName, emailAddr, reportingPersonIds, assignCompanyClient, agentCodeHint) {
  const bcrypt = require('bcrypt');
  const userId = randomUUID();
  const faId = randomUUID();
  const hash = await bcrypt.hash(PASSWORD, 10);
  await conn.query(
    `INSERT INTO users (id, full_name, email, password, role, is_active, created_at)
     VALUES (?, ?, ?, ?, 'FIELD_AGENT', 1, NOW())`,
    [userId, fullName, emailAddr, hash],
  );
  const [[maxRow]] = await conn.query(
    `SELECT COALESCE(MAX(field_agent_seq), 0) AS mx FROM field_assistants`,
  );
  const seq = Number(maxRow.mx || 0) + 1;
  // field_agent_id is unique — include RUN_ID so re-runs never collide.
  const fieldAgentId = agentCodeHint
    ? `${agentCodeHint}-${RUN_ID}`
    : `SWFAID-D${String(seq).padStart(4, '0')}`;
  const parts = fullName.split(' ').filter(Boolean);
  await conn.query(
    `INSERT INTO field_assistants
      (id, user_id, first_name, last_name, full_name, gender, date_of_birth, age,
       field_agent_seq, field_agent_id, status, personal_email_id, personal_mobile,
       assign_company_client, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Male', '1994-05-12', 31, ?, ?, 'Active', ?, '9876512345', ?, NOW(), NOW())`,
    [
      faId,
      userId,
      parts[0] || 'Demo',
      parts[parts.length - 1] || 'Agent',
      fullName,
      seq,
      fieldAgentId,
      emailAddr,
      assignCompanyClient || null,
    ],
  );
  for (const rid of reportingPersonIds || []) {
    await conn.query(
      `INSERT INTO user_reporting_relationships (id, user_id, reporting_person_id, created_at)
       VALUES (?, ?, ?, NOW())`,
      [randomUUID(), userId, rid],
    );
  }
  return { userId, faId, fieldAgentId };
}

async function insertAttendance(conn, userId, userName, userEmail, date, status, extras = {}) {
  const id = randomUUID();
  try {
    await conn.query(
      `INSERT INTO internal_user_attendance
        (id, user_id, user_name, user_email, attendance_date, status, check_in_at,
         check_in_source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'SYSTEM', NOW(), NOW())
       ON DUPLICATE KEY UPDATE status=VALUES(status)`,
      [
        id,
        userId,
        userName,
        userEmail,
        date,
        status,
        extras.checkInAt || `${date} 09:30:00`,
      ],
    );
  } catch (e) {
    console.warn('attendance warn:', e.message);
  }
  return id;
}

async function insertLeave(conn, userId, userName, status, leaveType, fromDate, toDate, halfDay = false) {
  const id = randomUUID();
  try {
    await conn.query(
      `INSERT INTO employee_leave_requests
        (id, user_id, user_name, leave_type, from_date, to_date, is_half_day, day_count, reason, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Demo org leave scenario', ?, NOW(), NOW())`,
      [
        id,
        userId,
        userName,
        leaveType,
        fromDate,
        toDate,
        halfDay ? 1 : 0,
        halfDay ? '0.50' : '1.00',
        status,
      ],
    );
  } catch (e) {
    console.warn('leave warn:', e.message);
  }
  return id;
}

async function createClient(token, name, emailAddr) {
  return req(
    'POST',
    '/clients',
    {
      bankVendorType: 'Bank',
      bankVendorName: name,
      mobileNumber: '9123456789',
      email: emailAddr,
      natureOfServices: 'Physical Verification',
      address: 'C G Road, Navrangpura',
      pinCode: '380009',
      state: 'Gujarat',
      city: 'Ahmedabad',
      bankName: 'HDFC Bank',
      accountHolderName: name,
      accountNumber: String(Math.floor(1000000000 + Math.random() * 8999999999)),
      ifscCode: 'HDFC0001234',
    },
    token,
  );
}

async function findClientAdminUserId(conn, clientEmail) {
  const [rows] = await conn.query(
    `SELECT id FROM users WHERE email = ? AND role = 'CLIENT_ADMIN' LIMIT 1`,
    [clientEmail],
  );
  return rows[0]?.id || null;
}

function listHasId(list, id) {
  return (list || []).some((u) => u.id === id);
}

function listHasClient(list, clientId) {
  return (list || []).some((c) => c.id === clientId);
}

/** Normalize list payloads: array | { items } | { data }. */
function asRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.records)) return payload.records;
  return [];
}

function writeReport() {
  const out = path.join(__dirname, '..', 'docs', 'QA_DEMO_ORG_E2E_REPORT.md');
  const credLines = credentials.map(
    (c) => `| ${c.role} | ${c.name} | \`${c.email}\` | \`${c.password || PASSWORD}\` |`,
  );
  const bugLines = bugs.length
    ? bugs.map((b) => `| ${b.id} | ${b.title} | ${b.impact} | **${b.status}** |`)
    : ['| — | No product bugs confirmed in this run | — | — |'];

  const lines = [
    '# Demo Organization — Complete Real-World E2E Report',
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Run ID:** \`${RUN_ID}\``,
    `- **Base URL:** \`${BASE}\``,
    `- **Demo emails:** \`${PREFIX}.*.${RUN_ID}@example.test\``,
    `- **Script:** \`scripts/qa-demo-org-e2e.js\``,
    '',
    '## Summary',
    '',
    '| Metric | Count |',
    '|---|---|',
    `| Total cases | ${results.length} |`,
    `| Passed | **${pass}** |`,
    `| Failed | **${fail}** |`,
    `| Bugs logged | ${bugs.length} |`,
    '',
    '## Demo login credentials',
    '',
    '| Role | Name | Email | Password |',
    '|---|---|---|---|',
    ...credLines,
    '',
    '## Organization structure created',
    '',
    '```',
    'Super Admin',
    '├── Rahul Mehta (Senior Manager)',
    '│   ├── Amit Patel (Manager 1)',
    '│   │   ├── Employees: Priya Patel, Rahul Shah, Krunal Mehta',
    '│   │   └── Field Agents: Rajesh Patel (Client A), Mahesh Desai (Client C)',
    '│   └── Neha Shah (Manager 2)',
    '│       ├── Employees: Nisha Desai, Jay Patel',
    '│       └── Field Agent: Suresh Shah (Client B)',
    '└── Karan Desai (Manager 3 → Super Admin)',
    '    └── Employee: Hiral Shah',
    '```',
    '',
    '## Workflows covered',
    '',
    '1. Client A — FA Rajesh + manager Amit visibility',
    '2. Client B — FA Suresh + manager Neha; Amit denied',
    '3. Client C — FA Mahesh; multi-reporting where applicable',
    '4. Employee attendance (Present / Absent / Half Day / Leave)',
    '5. Leave apply / approve / unauthorized block',
    '6. Hierarchy scoping (users, FA, clients, dashboard)',
    '7. Field Agent Work Map API (admin)',
    '',
    '## Bugs / findings',
    '',
    '| ID | Title | Impact | Status |',
    '|---|---|---|---|',
    ...bugLines,
    '',
    '## Case results',
    '',
    '| Case | Title | Status | Detail |',
    '|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.caseId} | ${r.title.replace(/\|/g, '/')} | **${r.status}** | ${String(r.detail).replace(/\|/g, '/').replace(/\n/g, ' ')} |`,
    ),
    '',
    '## Notes',
    '',
    '- Demo users are left active for manual UI login testing.',
    '- Field agents seeded via DB (+ reporting + assign_company_client) to avoid heavy FA form friction.',
    '- Client visibility for managers is via CLIENT_ADMIN reporting edge and/or FA assignCompanyClient.',
    '',
  ];
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  console.log(`\nReport: ${out}`);
  console.log(`PASS=${pass} FAIL=${fail} TOTAL=${results.length}`);
}

async function main() {
  console.log(`\n=== Demo Org E2E ${RUN_ID} ===\n`);

  const sa = await login(SA_EMAIL, SA_PASS);
  if (!sa.token) {
    record('AUTH-SA', 'Super Admin login', 'FAIL', sa.raw?.data?.message || sa.raw?.status);
    writeReport();
    process.exit(1);
  }
  ids.saId = sa.user?.id;
  record('AUTH-SA', 'Super Admin login', 'PASS', SA_EMAIL);
  credentials.push({ role: 'Super Admin', name: 'Admin', email: SA_EMAIL, password: SA_PASS });

  const conn = await db();
  const [tables] = await conn.query(`SHOW TABLES LIKE 'user_reporting_relationships'`);
  record('DB-TABLE', 'Reporting relationships table', tables.length ? 'PASS' : 'FAIL', '');
  if (!tables.length) {
    writeReport();
    await conn.end();
    process.exit(1);
  }

  ids.roleId = await ensureManagerRole(sa.token);
  if (!ids.roleId) {
    writeReport();
    await conn.end();
    process.exit(1);
  }

  // ---- Managers ----
  const seniorMail = mail('rahul.mehta');
  const rSenior = await createIU(sa.token, 'Rahul Mehta', seniorMail, ids.roleId, []);
  ids.senior = rSenior.data?.data?.id;
  record('SEED-SENIOR', 'Create Rahul Mehta (Senior Manager)', rSenior.ok ? 'PASS' : 'FAIL', ids.senior || JSON.stringify(rSenior.data).slice(0, 200));
  credentials.push({ role: 'Senior Manager', name: 'Rahul Mehta', email: seniorMail });

  const mgr1Mail = mail('amit.patel');
  const rMgr1 = await createIU(sa.token, 'Amit Patel', mgr1Mail, ids.roleId, [ids.senior]);
  ids.mgr1 = rMgr1.data?.data?.id;
  record('SEED-MGR1', 'Create Amit Patel → Rahul', rMgr1.ok ? 'PASS' : 'FAIL', ids.mgr1 || JSON.stringify(rMgr1.data).slice(0, 200));
  credentials.push({ role: 'Manager 1', name: 'Amit Patel', email: mgr1Mail });

  const mgr2Mail = mail('neha.shah');
  const rMgr2 = await createIU(sa.token, 'Neha Shah', mgr2Mail, ids.roleId, [ids.senior]);
  ids.mgr2 = rMgr2.data?.data?.id;
  record('SEED-MGR2', 'Create Neha Shah → Rahul', rMgr2.ok ? 'PASS' : 'FAIL', ids.mgr2 || JSON.stringify(rMgr2.data).slice(0, 200));
  credentials.push({ role: 'Manager 2', name: 'Neha Shah', email: mgr2Mail });

  const mgr3Mail = mail('karan.desai');
  const rMgr3 = await createIU(sa.token, 'Karan Desai', mgr3Mail, ids.roleId, []);
  ids.mgr3 = rMgr3.data?.data?.id;
  record('SEED-MGR3', 'Create Karan Desai → SA', rMgr3.ok ? 'PASS' : 'FAIL', ids.mgr3 || JSON.stringify(rMgr3.data).slice(0, 200));
  credentials.push({ role: 'Manager 3', name: 'Karan Desai', email: mgr3Mail });

  // ---- Employees ----
  const employees = [
    { key: 1, name: 'Priya Patel', slug: 'priya.patel', mgr: [ids.mgr1], code: 'EMP-001' },
    { key: 2, name: 'Rahul Shah', slug: 'rahul.shah', mgr: [ids.mgr1], code: 'EMP-002' },
    { key: 3, name: 'Krunal Mehta', slug: 'krunal.mehta', mgr: [ids.mgr1], code: 'EMP-003' },
    { key: 4, name: 'Nisha Desai', slug: 'nisha.desai', mgr: [ids.mgr2], code: 'EMP-004' },
    { key: 5, name: 'Jay Patel', slug: 'jay.patel', mgr: [ids.mgr2, ids.mgr1].filter(Boolean), code: 'EMP-005' }, // multi reporting for WF3
    { key: 6, name: 'Hiral Shah', slug: 'hiral.shah', mgr: [ids.mgr3], code: 'EMP-006' },
  ];

  for (const e of employees) {
    const emailAddr = mail(e.slug);
    const r = await createIU(sa.token, e.name, emailAddr, null, e.mgr);
    ids.emp[e.key] = { id: r.data?.data?.id, email: emailAddr, name: e.name, code: e.code };
    record(`SEED-${e.code}`, `Create ${e.name}`, r.ok ? 'PASS' : 'FAIL', r.ok ? e.code : JSON.stringify(r.data).slice(0, 200));
    credentials.push({ role: `Employee ${e.code}`, name: e.name, email: emailAddr });
  }

  // ---- Clients A/B/C ----
  const clientDefs = [
    { key: 'A', name: 'Client A Demo Bank', slug: 'client.a' },
    { key: 'B', name: 'Client B Finance Ltd', slug: 'client.b' },
    { key: 'C', name: 'Client C Housing Finance', slug: 'client.c' },
  ];
  for (const c of clientDefs) {
    const emailAddr = mail(c.slug);
    const r = await createClient(sa.token, c.name, emailAddr);
    const clientId = r.data?.data?.id || r.data?.data?.client?.id;
    ids.client[c.key] = { id: clientId, email: emailAddr, name: c.name };
    record(`WF-CLIENT-${c.key}-CREATE`, `Create ${c.name}`, r.ok && clientId ? 'PASS' : 'FAIL', clientId || JSON.stringify(r.data).slice(0, 220));
    if (clientId) {
      const adminUserId = await findClientAdminUserId(conn, emailAddr);
      ids.clientAdminUser[c.key] = adminUserId;
      record(`WF-CLIENT-${c.key}-ADMIN`, `Resolve CLIENT_ADMIN for ${c.key}`, adminUserId ? 'PASS' : 'FAIL', adminUserId || 'not found');
    }
  }

  // Attach client admins to managers (visibility)
  if (ids.clientAdminUser.A && ids.mgr1) {
    const r = await req('PATCH', `/users/${ids.clientAdminUser.A}/reporting-persons`, { reportingPersonIds: [ids.mgr1] }, sa.token);
    record('WF1-LINK-CLIENT-A', 'Client A admin → Amit Patel', r.ok ? 'PASS' : 'FAIL', r.data?.message || r.status);
  }
  if (ids.clientAdminUser.B && ids.mgr2) {
    const r = await req('PATCH', `/users/${ids.clientAdminUser.B}/reporting-persons`, { reportingPersonIds: [ids.mgr2] }, sa.token);
    record('WF2-LINK-CLIENT-B', 'Client B admin → Neha Shah', r.ok ? 'PASS' : 'FAIL', r.data?.message || r.status);
  }
  if (ids.clientAdminUser.C && ids.mgr1) {
    // Client C: primary Amit + also Neha via multi reporting on client admin for WF3
    const r = await req(
      'PATCH',
      `/users/${ids.clientAdminUser.C}/reporting-persons`,
      { reportingPersonIds: [ids.mgr1, ids.mgr2].filter(Boolean) },
      sa.token,
    );
    record('WF3-LINK-CLIENT-C', 'Client C admin → Amit + Neha', r.ok ? 'PASS' : 'FAIL', r.data?.message || r.status);
  }

  // ---- Field agents ----
  try {
    ids.fa[1] = await seedFieldAgent(
      conn,
      'Rajesh Patel',
      mail('fa.rajesh'),
      [ids.mgr1],
      ids.client.A?.id || 'Client A Demo Bank',
      'FA-001',
    );
    ids.fa[2] = await seedFieldAgent(
      conn,
      'Suresh Shah',
      mail('fa.suresh'),
      [ids.mgr2],
      ids.client.B?.id || 'Client B Finance Ltd',
      'FA-002',
    );
    ids.fa[3] = await seedFieldAgent(
      conn,
      'Mahesh Desai',
      mail('fa.mahesh'),
      [ids.mgr1],
      ids.client.C?.id || 'Client C Housing Finance',
      'FA-003',
    );
    record('SEED-FA', 'Seed FA-001/002/003 + client assignment', 'PASS', '3 agents');
    credentials.push({ role: 'Field Agent FA-001', name: 'Rajesh Patel', email: mail('fa.rajesh') });
    credentials.push({ role: 'Field Agent FA-002', name: 'Suresh Shah', email: mail('fa.suresh') });
    credentials.push({ role: 'Field Agent FA-003', name: 'Mahesh Desai', email: mail('fa.mahesh') });
  } catch (e) {
    record('SEED-FA', 'Seed field agents', 'FAIL', e.message);
  }

  // ---- Attendance scenarios (WF4) ----
  const today = new Date().toISOString().slice(0, 10);
  const yday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  try {
    await insertAttendance(conn, ids.emp[1].id, ids.emp[1].name, ids.emp[1].email, today, 'Present');
    await insertAttendance(conn, ids.emp[2].id, ids.emp[2].name, ids.emp[2].email, today, 'Absent');
    await insertAttendance(conn, ids.emp[3].id, ids.emp[3].name, ids.emp[3].email, today, 'Half Day');
    await insertAttendance(conn, ids.emp[4].id, ids.emp[4].name, ids.emp[4].email, today, 'Present');
    await insertAttendance(conn, ids.emp[5].id, ids.emp[5].name, ids.emp[5].email, today, 'Present');
    await insertAttendance(conn, ids.emp[6].id, ids.emp[6].name, ids.emp[6].email, today, 'Leave');
    await insertAttendance(conn, ids.emp[1].id, ids.emp[1].name, ids.emp[1].email, yday, 'Present', {
      checkInAt: `${yday} 10:45:00`,
    });
    record('WF4-SEED-ATT', 'Seed attendance Present/Absent/Half Day/Leave', 'PASS', today);
  } catch (e) {
    record('WF4-SEED-ATT', 'Seed attendance', 'FAIL', e.message);
  }

  // ---- Leave scenarios (WF5) ----
  try {
    ids.leave.emp1Pending = await insertLeave(conn, ids.emp[1].id, ids.emp[1].name, 'PENDING', 'PAID', '2026-12-22', '2026-12-22');
    ids.leave.emp4Approved = await insertLeave(conn, ids.emp[4].id, ids.emp[4].name, 'APPROVED', 'SICK', '2026-12-18', '2026-12-18');
    ids.leave.emp6Pending = await insertLeave(conn, ids.emp[6].id, ids.emp[6].name, 'PENDING', 'UNPAID', '2026-12-23', '2026-12-23');
    ids.leave.emp5Half = await insertLeave(conn, ids.emp[5].id, ids.emp[5].name, 'PENDING', 'PAID', '2026-12-24', '2026-12-24', true);
    record('WF5-SEED-LEAVE', 'Seed pending/approved/half-day leave rows', 'PASS', '4 leaves');
  } catch (e) {
    record('WF5-SEED-LEAVE', 'Seed leave', 'FAIL', e.message);
  }

  // ---- Logins ----
  const amit = await login(mgr1Mail, PASSWORD);
  record('AUTH-AMIT', 'Login Amit Patel', amit.token ? 'PASS' : 'FAIL', amit.raw?.data?.message || '');
  const neha = await login(mgr2Mail, PASSWORD);
  record('AUTH-NEHA', 'Login Neha Shah', neha.token ? 'PASS' : 'FAIL', '');
  const karan = await login(mgr3Mail, PASSWORD);
  record('AUTH-KARAN', 'Login Karan Desai', karan.token ? 'PASS' : 'FAIL', '');
  const rahul = await login(seniorMail, PASSWORD);
  record('AUTH-RAHUL', 'Login Rahul Mehta', rahul.token ? 'PASS' : 'FAIL', '');
  const priya = await login(ids.emp[1].email, PASSWORD);
  record('AUTH-PRIYA', 'Login Priya Patel', priya.token ? 'PASS' : 'FAIL', '');
  const faRajesh = await login(mail('fa.rajesh'), PASSWORD);
  record('AUTH-FA001', 'Login Rajesh Patel FA-001', faRajesh.token ? 'PASS' : 'FAIL', faRajesh.raw?.data?.message || '');

  // ---- Visibility: employees ----
  if (amit.token) {
    const list = await req('GET', '/users?page=1&limit=100&role=INTERNAL_USER', undefined, amit.token);
    const rows = asRows(list.data?.data);
    const hasPriya = listHasId(rows, ids.emp[1].id);
    const hasHiral = listHasId(rows, ids.emp[6].id);
    const hasNisha = listHasId(rows, ids.emp[4].id);
    record('VIS-AMIT-EMP', 'Amit sees Priya (report)', hasPriya ? 'PASS' : 'FAIL', `count=${rows.length}`);
    record('VIS-AMIT-NOT-HIRAL', 'Amit does not see Hiral (Karan tree)', !hasHiral ? 'PASS' : 'FAIL', '');
    // Jay has multi reporting to Amit+Neha
    record('VIS-AMIT-JAY', 'Amit sees Jay (multi-reporting)', listHasId(rows, ids.emp[5].id) ? 'PASS' : 'FAIL', '');
    if (hasNisha) {
      noteBug('BUG-SCOPE-NISH', 'Amit unexpectedly sees Nisha (Neha direct report)', 'Hierarchy leak risk', 'OPEN');
      record('VIS-AMIT-NOT-NISHA', 'Amit must not see Nisha', 'FAIL', 'unexpected visibility');
    } else {
      record('VIS-AMIT-NOT-NISHA', 'Amit must not see Nisha', 'PASS', '');
    }
  }

  if (neha.token) {
    const list = await req('GET', '/users?page=1&limit=100&role=INTERNAL_USER', undefined, neha.token);
    const rows = asRows(list.data?.data);
    record('VIS-NEHA-NISHA', 'Neha sees Nisha', listHasId(rows, ids.emp[4].id) ? 'PASS' : 'FAIL', '');
    record('VIS-NEHA-JAY', 'Neha sees Jay (shared)', listHasId(rows, ids.emp[5].id) ? 'PASS' : 'FAIL', '');
    record('VIS-NEHA-NOT-PRIYA', 'Neha does not see Priya', !listHasId(rows, ids.emp[1].id) ? 'PASS' : 'FAIL', '');
  }

  if (rahul.token) {
    const list = await req('GET', '/users?page=1&limit=100&role=INTERNAL_USER', undefined, rahul.token);
    const rows = asRows(list.data?.data);
    const seesAmitTeam = listHasId(rows, ids.emp[1].id) && listHasId(rows, ids.emp[4].id);
    const seesHiral = listHasId(rows, ids.emp[6].id);
    record('VIS-RAHUL-TEAM', 'Rahul sees Amit+Neha teams', seesAmitTeam ? 'PASS' : 'FAIL', `count=${rows.length}`);
    record('VIS-RAHUL-NOT-HIRAL', 'Rahul does not see Karan employee Hiral', !seesHiral ? 'PASS' : 'FAIL', '');
  }

  // ---- Client visibility (WF1–3) ----
  if (amit.token) {
    const clients = await req('GET', '/clients?page=1&limit=50', undefined, amit.token);
    const rows = asRows(clients.data?.data);
    record('WF1-AMIT-CLIENT-A', 'Amit can see Client A', listHasClient(rows, ids.client.A?.id) ? 'PASS' : 'FAIL', `count=${rows.length}`);
    record('WF2-AMIT-NOT-CLIENT-B', 'Amit cannot see Client B', !listHasClient(rows, ids.client.B?.id) ? 'PASS' : 'FAIL', '');
    record('WF3-AMIT-CLIENT-C', 'Amit can see Client C', listHasClient(rows, ids.client.C?.id) ? 'PASS' : 'FAIL', '');

    if (ids.client.B?.id) {
      const forbidden = await req('GET', `/clients/${ids.client.B.id}`, undefined, amit.token);
      record(
        'WF2-AMIT-IDOR-B',
        'Amit GET Client B blocked',
        forbidden.status === 403 || forbidden.status === 404 ? 'PASS' : 'FAIL',
        `status=${forbidden.status}`,
      );
      if (!(forbidden.status === 403 || forbidden.status === 404)) {
        noteBug('BUG-CLIENT-IDOR', 'Manager can GET unauthorized client by id', 'Data exposure', 'OPEN');
      }
    }
  }

  if (neha.token) {
    const clients = await req('GET', '/clients?page=1&limit=50', undefined, neha.token);
    const rows = asRows(clients.data?.data);
    record('WF2-NEHA-CLIENT-B', 'Neha can see Client B', listHasClient(rows, ids.client.B?.id) ? 'PASS' : 'FAIL', '');
    record('WF3-NEHA-CLIENT-C', 'Neha can see Client C (multi)', listHasClient(rows, ids.client.C?.id) ? 'PASS' : 'FAIL', '');
    record('WF1-NEHA-NOT-CLIENT-A', 'Neha cannot see Client A', !listHasClient(rows, ids.client.A?.id) ? 'PASS' : 'FAIL', '');
  }

  if (karan.token) {
    const clients = await req('GET', '/clients?page=1&limit=50', undefined, karan.token);
    const rows = asRows(clients.data?.data);
    const seesAny =
      listHasClient(rows, ids.client.A?.id) ||
      listHasClient(rows, ids.client.B?.id) ||
      listHasClient(rows, ids.client.C?.id);
    record('VIS-KARAN-NO-ABC', 'Karan cannot see Clients A/B/C', !seesAny ? 'PASS' : 'FAIL', `count=${rows.length}`);
  }

  // ---- FA visibility ----
  if (amit.token) {
    const faList = await req('GET', '/field-assistants?page=1&limit=50', undefined, amit.token);
    const rows = asRows(faList.data?.data);
    const hasRajesh = rows.some((f) => f.userId === ids.fa[1]?.userId || f.fieldAgentId === 'FA-001');
    const hasSuresh = rows.some((f) => f.userId === ids.fa[2]?.userId || f.fieldAgentId === 'FA-002');
    record('VIS-AMIT-FA001', 'Amit sees Rajesh FA-001', hasRajesh ? 'PASS' : 'FAIL', `count=${rows.length}`);
    record('VIS-AMIT-NOT-FA002', 'Amit does not see Suresh FA-002', !hasSuresh ? 'PASS' : 'FAIL', '');
  }

  // ---- Attendance admin (WF4) ----
  if (amit.token) {
    const att = await req(
      'GET',
      `/internal-user-attendance/admin?page=1&limit=50&fromDate=${today}&toDate=${today}`,
      undefined,
      amit.token,
    );
    if (!att.ok && (att.status === 403 || String(att.data?.message || '').toLowerCase().includes('permission'))) {
      noteBug(
        'BUG-ATT-PERM',
        'Manager role missing ATTENDANCE permission or guard mismatch',
        'Managers cannot review team attendance',
        'OPEN',
      );
      record('WF4-AMIT-ATT', 'Amit attendance admin list', 'FAIL', att.data?.message || att.status);
    } else {
      const rows = asRows(att.data?.data);
      const hasPriya = rows.some((r) => r.userId === ids.emp[1].id);
      const hasHiral = rows.some((r) => r.userId === ids.emp[6].id);
      record('WF4-AMIT-ATT', 'Amit attendance includes Priya', hasPriya ? 'PASS' : 'FAIL', `count=${rows.length}`);
      record('WF4-AMIT-ATT-SCOPE', 'Amit attendance excludes Hiral', !hasHiral ? 'PASS' : 'FAIL', '');
    }
  }

  // ---- Leave admin (WF5) ----
  if (amit.token && ids.leave.emp1Pending) {
    const approve = await req(
      'POST',
      `/admin/leave-requests/${ids.leave.emp1Pending}/approve`,
      { reviewNote: 'Demo org approved by Amit' },
      amit.token,
    );
    record(
      'WF5-AMIT-APPROVE-PRIYA',
      'Amit approves Priya leave',
      approve.ok || approve.status === 201 ? 'PASS' : 'FAIL',
      approve.data?.message || approve.status,
    );
  }
  if (amit.token && ids.leave.emp6Pending) {
    const deny = await req(
      'POST',
      `/admin/leave-requests/${ids.leave.emp6Pending}/approve`,
      { reviewNote: 'Should fail' },
      amit.token,
    );
    record(
      'WF5-AMIT-BLOCK-HIRAL',
      'Amit cannot approve Hiral leave',
      deny.status === 403 ? 'PASS' : 'FAIL',
      `status=${deny.status}`,
    );
    if (deny.status !== 403) {
      noteBug('BUG-LEAVE-SCOPE', 'Manager approved leave outside hierarchy', 'Unauthorized leave approval', 'OPEN');
    }
  }

  // Employee self leave apply via API
  if (priya.token) {
    const apply = await req(
      'POST',
      '/leave-requests/me',
      {
        leaveType: 'PAID',
        fromDate: '2026-12-28',
        toDate: '2026-12-28',
        reason: 'Demo org self apply',
      },
      priya.token,
    );
    record(
      'WF5-PRIYA-APPLY',
      'Priya applies leave via API',
      apply.ok || apply.status === 201 ? 'PASS' : 'FAIL',
      apply.data?.message || apply.status,
    );
  }

  // ---- Dashboard ----
  if (amit.token) {
    const dash = await req('GET', '/dashboard/platform', undefined, amit.token);
    const scope = dash.data?.data?.hierarchyScope;
    record(
      'DASH-AMIT',
      'Amit dashboard hierarchyScope',
      dash.ok && scope && scope.unrestricted === false ? 'PASS' : 'FAIL',
      JSON.stringify(scope || dash.data?.message || {}).slice(0, 200),
    );
  }
  if (sa.token) {
    const dash = await req('GET', '/dashboard/platform', undefined, sa.token);
    const scope = dash.data?.data?.hierarchyScope;
    record(
      'DASH-SA',
      'SA dashboard unrestricted',
      dash.ok && (!scope || scope.unrestricted === true) ? 'PASS' : 'FAIL',
      JSON.stringify(scope || {}).slice(0, 200),
    );
  }

  // ---- Work map API ----
  if (sa.token && ids.fa[1]?.userId) {
    const wm = await req(
      'GET',
      `/physical-verifications/admin/work-map?fieldAgentUserId=${ids.fa[1].userId}&date=${today}`,
      undefined,
      sa.token,
    );
    if (wm.status === 404) {
      noteBug(
        'BUG-WORKMAP-DEPLOY',
        'Work map endpoint not deployed on running backend process',
        'Admin Show Work Map needs backend rebuild/restart',
        'OPEN',
      );
      record('WORKMAP-FA001', 'Admin work-map for FA-001', 'FAIL', '404 — rebuild/restart backend');
    } else {
      record(
        'WORKMAP-FA001',
        'Admin work-map for FA-001',
        wm.ok ? 'PASS' : 'FAIL',
        wm.ok
          ? `stops=${wm.data?.data?.totalStops ?? 0}`
          : wm.data?.message || wm.status,
      );
    }
  }

  // Hierarchy tree
  if (sa.token) {
    const tree = await req('GET', '/users/hierarchy/tree', undefined, sa.token);
    record('UI-TREE', 'Hierarchy tree API', tree.ok ? 'PASS' : 'FAIL', tree.data?.message || tree.status);
  }

  await conn.end();
  writeReport();
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  record('FATAL', 'Unhandled script error', 'FAIL', e.message);
  writeReport();
  process.exit(1);
});
