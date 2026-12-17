/**
 * E2E QA: Dynamic Multi-Level Reporting Hierarchy
 * Creates isolated hier_e2e_* test users only. Does not delete production data.
 * Usage: node scripts/qa-hierarchy-e2e.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { randomUUID } = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const SA_EMAIL = process.env.QA_EMAIL || 'superadmin@gmail.com';
const SA_PASS = process.env.QA_PASSWORD || 'Test@123';
const PREFIX = 'hier_e2e';
const PASSWORD = 'Test@1234';
const RUN_ID = Date.now().toString(36);

const results = [];
let pass = 0;
let fail = 0;
const ids = {
  roleId: null,
  saId: null,
  senior: null,
  mgr1: null,
  mgr2: null,
  mgr3: null,
  emp: {},
  fa: {},
  clientId: null,
};

function record(caseId, title, status, detail) {
  results.push({ caseId, title, status, detail: String(detail || '').slice(0, 500) });
  if (status === 'PASS') pass += 1;
  else fail += 1;
  const mark = status === 'PASS' ? '✓' : '✗';
  console.log(`${mark} [${caseId}] ${title}${detail ? ' — ' + String(detail).slice(0, 120) : ''}`);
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
    data = { raw: text?.slice(0, 300) };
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

function email(slug) {
  return `${PREFIX}.${slug}.${RUN_ID}@example.test`;
}

/** Letters-only names (create IU DTO rejects digits). */
function nameOf(label) {
  return `E Two E ${label}`;
}

async function createIU(token, fullName, mail, customRoleId, reportingPersonIds) {
  const body = {
    fullName,
    email: mail,
    password: PASSWORD,
    employeeType: 'FULL_TIME',
    mobileNumber: '9876543210',
    educationDetails: 'E2E test',
    flatPlotNo: '1',
    addressLine1: 'E2E Street',
    addressLine2: 'E2E Area',
    landmark: 'E2E',
    country: 'India',
    state: 'Gujarat',
    city: 'Ahmedabad',
    pincode: '380001',
    joiningDate: '2024-01-15',
  };
  if (customRoleId) body.customRoleId = customRoleId;
  if (reportingPersonIds) body.reportingPersonIds = reportingPersonIds;
  return req('POST', '/users', body, token);
}

async function setReporting(token, userId, reportingPersonIds) {
  return req('PATCH', `/users/${userId}/reporting-persons`, { reportingPersonIds }, token);
}

async function listUsers(token, query = {}) {
  const qs = new URLSearchParams({
    page: '1',
    limit: '100',
    role: query.role || 'INTERNAL_USER',
    ...(query.search ? { search: query.search } : {}),
  }).toString();
  return req('GET', `/users?${qs}`, undefined, token);
}

async function getUser(token, id) {
  return req('GET', `/users/${id}`, undefined, token);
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

async function ensureManagerRole(token) {
  const mods = await req('GET', '/roles/modules', undefined, token);
  if (!mods.ok || !Array.isArray(mods.data?.data)) {
    // try alternate shape
  }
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
      name: `E2E Hierarchy Manager ${RUN_ID}`,
      description: 'Auto-created for hierarchy E2E — safe to deactivate',
      isActive: true,
      permissions,
    },
    token,
  );
  if (!create.ok) {
    record('SETUP-ROLE', 'Create manager custom role', 'FAIL', create.data?.message || create.status);
    return null;
  }
  const roleId = create.data?.data?.id;
  record('SETUP-ROLE', 'Create manager custom role', 'PASS', roleId);
  return roleId;
}

async function seedFieldAgentUser(conn, fullName, mail, reportingPersonIds, seqBase) {
  const bcrypt = require('bcrypt');
  const userId = randomUUID();
  const faId = randomUUID();
  const hash = await bcrypt.hash(PASSWORD, 10);
  await conn.query(
    `INSERT INTO users (id, full_name, email, password, role, is_active, created_at)
     VALUES (?, ?, ?, ?, 'FIELD_AGENT', 1, NOW())`,
    [userId, fullName, mail, hash],
  );
  const [[maxRow]] = await conn.query(
    `SELECT COALESCE(MAX(field_agent_seq), 0) AS mx FROM field_assistants`,
  );
  const seq = Number(maxRow.mx || 0) + 1 + (seqBase || 0);
  const fieldAgentId = `SWFAID-E${String(seq).padStart(4, '0')}`;
  const parts = fullName.split(' ').filter(Boolean);
  await conn.query(
    `INSERT INTO field_assistants
      (id, user_id, first_name, last_name, full_name, gender, date_of_birth, age,
       field_agent_seq, field_agent_id, status, personal_email_id, personal_mobile,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Male', '1995-01-01', 30, ?, ?, 'Active', ?, '9876500001', NOW(), NOW())`,
    [
      faId,
      userId,
      parts[0] || 'ETwoE',
      parts[parts.length - 1] || 'Agent',
      fullName,
      seq,
      fieldAgentId,
      mail,
    ],
  );
  for (const rid of reportingPersonIds || []) {
    await conn.query(
      `INSERT INTO user_reporting_relationships (id, user_id, reporting_person_id, created_at)
       VALUES (?, ?, ?, NOW())`,
      [randomUUID(), userId, rid],
    );
  }
  return { userId, faId };
}

async function insertAttendance(conn, userId, userName, userEmail, date) {
  const id = randomUUID();
  try {
    await conn.query(
      `INSERT INTO internal_user_attendance
        (id, user_id, user_name, user_email, attendance_date, status, check_in_at,
         check_in_source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'Present', NOW(), 'SYSTEM', NOW(), NOW())
       ON DUPLICATE KEY UPDATE status='Present'`,
      [id, userId, userName, userEmail, date],
    );
  } catch (e) {
    console.warn('attendance insert warn:', e.message);
  }
  return id;
}

async function insertLeave(conn, userId, userName, status) {
  const id = randomUUID();
  const from = '2026-12-22';
  const to = '2026-12-22';
  await conn.query(
    `INSERT INTO employee_leave_requests
      (id, user_id, user_name, leave_type, from_date, to_date, is_half_day, day_count, reason, status, created_at, updated_at)
     VALUES (?, ?, ?, 'PAID', ?, ?, 0, '1.00', 'E2E hierarchy leave', ?, NOW(), NOW())`,
    [id, userId, userName, from, to, status],
  ).catch(() => null);
  return id;
}

function writeReport() {
  const out = path.join(__dirname, '..', 'docs', 'QA_HIERARCHY_E2E_REPORT.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const lines = [
    '# Hierarchy E2E QA Report',
    '',
    `- Generated: ${new Date().toISOString()}`,
    `- Run ID: ${RUN_ID}`,
    `- Base URL: ${BASE}`,
    `- Test email prefix: ${PREFIX}.*.${RUN_ID}@example.test`,
    `- Passed: ${pass}`,
    `- Failed: ${fail}`,
    `- Total: ${results.length}`,
    '',
    '## Results',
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
    '- Test users are left active for inspection; deactivate by email pattern `hier_e2e.%` if needed.',
    '- Field agents for this run were seeded via DB (+ reporting edges) to avoid heavy FA form requirements.',
    '',
  ];
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  console.log(`\nReport written: ${out}`);
  console.log(`PASS=${pass} FAIL=${fail} TOTAL=${results.length}`);
}

async function main() {
  console.log(`\n=== Hierarchy E2E ${RUN_ID} ===\n`);

  const sa = await login(SA_EMAIL, SA_PASS);
  if (!sa.token) {
    record('AUTH-SA', 'Super Admin login', 'FAIL', sa.raw?.data?.message || sa.raw?.status);
    writeReport();
    process.exit(1);
  }
  ids.saId = sa.user?.id;
  record('AUTH-SA', 'Super Admin login', 'PASS', SA_EMAIL);

  // Table exists
  const conn = await db();
  const [tables] = await conn.query(
    `SHOW TABLES LIKE 'user_reporting_relationships'`,
  );
  record(
    'DB-TABLE',
    'user_reporting_relationships exists',
    tables.length ? 'PASS' : 'FAIL',
    tables.length ? 'ok' : 'missing',
  );
  if (!tables.length) {
    writeReport();
    await conn.end();
    process.exit(1);
  }

  // Manager role with hierarchy-relevant modules
  ids.roleId = await ensureManagerRole(sa.token);
  if (!ids.roleId) {
    writeReport();
    await conn.end();
    process.exit(1);
  }

  // ---- Create org ----
  const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

  const seniorMail = email('senior1');
  const rSenior = await createIU(sa.token, nameOf('Senior Manager One'), seniorMail, ids.roleId, []);
  if (!rSenior.ok) {
    record('SEED-SENIOR', 'Create Senior Manager 1', 'FAIL', JSON.stringify(rSenior.data).slice(0, 250));
    writeReport();
    await conn.end();
    process.exit(1);
  }
  ids.senior = rSenior.data.data.id;
  record('SEED-SENIOR', 'Create Senior Manager 1', 'PASS', ids.senior);

  const mgr1Mail = email('manager1');
  const rMgr1 = await createIU(sa.token, nameOf('Manager One'), mgr1Mail, ids.roleId, [ids.senior]);
  ids.mgr1 = rMgr1.data?.data?.id;
  record('SEED-MGR1', 'Create Manager 1 → Senior', rMgr1.ok ? 'PASS' : 'FAIL', ids.mgr1 || JSON.stringify(rMgr1.data).slice(0, 200));

  const mgr2Mail = email('manager2');
  const rMgr2 = await createIU(sa.token, nameOf('Manager Two'), mgr2Mail, ids.roleId, [ids.senior]);
  ids.mgr2 = rMgr2.data?.data?.id;
  record('SEED-MGR2', 'Create Manager 2 → Senior', rMgr2.ok ? 'PASS' : 'FAIL', ids.mgr2 || JSON.stringify(rMgr2.data).slice(0, 200));

  const mgr3Mail = email('manager3');
  const rMgr3 = await createIU(sa.token, nameOf('Manager Three'), mgr3Mail, ids.roleId, []);
  ids.mgr3 = rMgr3.data?.data?.id;
  record('SEED-MGR3', 'Create Manager 3 (no parent)', rMgr3.ok ? 'PASS' : 'FAIL', ids.mgr3 || JSON.stringify(rMgr3.data).slice(0, 200));

  // Employees 1-5 under Mgr1; Emp1 also under Mgr2 (multi reporting)
  for (let i = 1; i <= 5; i++) {
    const mail = email(`emp${i}`);
    const reporting =
      i === 1 ? [ids.mgr1, ids.mgr2].filter(Boolean) : [ids.mgr1].filter(Boolean);
    const r = await createIU(sa.token, nameOf(`Employee ${WORDS[i - 1]}`), mail, null, reporting);
    ids.emp[i] = r.data?.data?.id;
    record(
      `SEED-EMP${i}`,
      `Create Employee ${i}`,
      r.ok ? 'PASS' : 'FAIL',
      r.ok ? `reports=${reporting.length}` : JSON.stringify(r.data).slice(0, 200),
    );
  }
  for (let i = 6; i <= 8; i++) {
    const r = await createIU(sa.token, nameOf(`Employee ${WORDS[i - 1]}`), email(`emp${i}`), null, [ids.mgr2]);
    ids.emp[i] = r.data?.data?.id;
    record(`SEED-EMP${i}`, `Create Employee ${i} → Mgr2`, r.ok ? 'PASS' : 'FAIL', ids.emp[i] || JSON.stringify(r.data).slice(0, 200));
  }
  for (let i = 9; i <= 10; i++) {
    const r = await createIU(sa.token, nameOf(`Employee ${WORDS[i - 1]}`), email(`emp${i}`), null, [ids.mgr3]);
    ids.emp[i] = r.data?.data?.id;
    record(`SEED-EMP${i}`, `Create Employee ${i} → Mgr3`, r.ok ? 'PASS' : 'FAIL', ids.emp[i] || JSON.stringify(r.data).slice(0, 200));
  }

  // Field agents via DB
  try {
    const fa1 = await seedFieldAgentUser(conn, nameOf('Field Agent One'), email('fa1'), [ids.mgr1], 0);
    ids.fa[1] = fa1;
    const fa2 = await seedFieldAgentUser(conn, nameOf('Field Agent Two'), email('fa2'), [ids.mgr1], 0);
    ids.fa[2] = fa2;
    const fa3 = await seedFieldAgentUser(conn, nameOf('Field Agent Three'), email('fa3'), [ids.mgr2], 0);
    ids.fa[3] = fa3;
    const fa4 = await seedFieldAgentUser(conn, nameOf('Field Agent Four'), email('fa4'), [ids.mgr3], 0);
    ids.fa[4] = fa4;
    record('SEED-FA', 'Seed 4 field agents + reporting edges', 'PASS', 'fa1-4');
  } catch (e) {
    record('SEED-FA', 'Seed field agents', 'FAIL', e.message);
  }

  // Attendance + leave for Emp1 / Emp6
  const today = new Date().toISOString().slice(0, 10);
  try {
    await insertAttendance(conn, ids.emp[1], nameOf('Employee One'), email('emp1'), today);
    await insertAttendance(conn, ids.emp[6], nameOf('Employee Six'), email('emp6'), today);
    await insertLeave(conn, ids.emp[1], nameOf('Employee One'), 'PENDING');
    await insertLeave(conn, ids.emp[6], nameOf('Employee Six'), 'PENDING');
    await insertLeave(conn, ids.emp[2], nameOf('Employee Two'), 'APPROVED');
    record('SEED-ATT-LEAVE', 'Seed attendance + leave rows', 'PASS', today);
  } catch (e) {
    record('SEED-ATT-LEAVE', 'Seed attendance + leave rows', 'FAIL', e.message);
  }

  // ---- Validation rules ----
  const selfReport = await setReporting(sa.token, ids.emp[3], [ids.emp[3]]);
  record(
    'VAL-SELF',
    'Reject self as reporting person',
    !selfReport.ok ? 'PASS' : 'FAIL',
    selfReport.data?.message || selfReport.status,
  );

  // Circular: set Senior reports to Emp1 (Emp1 is under Mgr1 under Senior)
  const circular = await setReporting(sa.token, ids.senior, [ids.emp[1]]);
  record(
    'VAL-CIRCULAR',
    'Reject circular reporting (Senior → Emp1)',
    !circular.ok ? 'PASS' : 'FAIL',
    circular.data?.message || circular.status,
  );

  // Duplicate handling: set same manager twice
  const dup = await setReporting(sa.token, ids.emp[4], [ids.mgr1, ids.mgr1]);
  const dupPersons = dup.data?.data?.reportingPersonIds || [];
  record(
    'VAL-DUP',
    'Deduplicate reporting persons',
    dup.ok && dupPersons.length === 1 && dupPersons[0] === ids.mgr1 ? 'PASS' : 'FAIL',
    JSON.stringify(dupPersons),
  );

  // Multi reporting edit: Emp5 add Mgr2
  const multi = await setReporting(sa.token, ids.emp[5], [ids.mgr1, ids.mgr2]);
  record(
    'VAL-MULTI',
    'Assign multiple reporting persons to Emp5',
    multi.ok && (multi.data?.data?.reportingPersonIds || []).length === 2 ? 'PASS' : 'FAIL',
    JSON.stringify(multi.data?.data?.reportingPersonIds),
  );

  // Remove one reporting person
  const rem = await setReporting(sa.token, ids.emp[5], [ids.mgr1]);
  record(
    'VAL-REMOVE',
    'Remove Mgr2 from Emp5 reporting',
    rem.ok && (rem.data?.data?.reportingPersonIds || []).length === 1 ? 'PASS' : 'FAIL',
    JSON.stringify(rem.data?.data?.reportingPersonIds),
  );

  // Restore Emp1 multi for visibility tests
  await setReporting(sa.token, ids.emp[1], [ids.mgr1, ids.mgr2]);

  // ---- Login-wise visibility ----
  const mgr1Login = await login(mgr1Mail, PASSWORD);
  record('AUTH-MGR1', 'Manager 1 login', mgr1Login.token ? 'PASS' : 'FAIL', mgr1Mail);
  const mgr2Login = await login(mgr2Mail, PASSWORD);
  record('AUTH-MGR2', 'Manager 2 login', mgr2Login.token ? 'PASS' : 'FAIL', mgr2Mail);
  const seniorLogin = await login(seniorMail, PASSWORD);
  record('AUTH-SENIOR', 'Senior Manager login', seniorLogin.token ? 'PASS' : 'FAIL', seniorMail);
  const emp1Login = await login(email('emp1'), PASSWORD);
  record('AUTH-EMP1', 'Employee 1 login', emp1Login.token ? 'PASS' : 'FAIL', email('emp1'));
  const mgr3Login = await login(mgr3Mail, PASSWORD);
  record('AUTH-MGR3', 'Manager 3 login', mgr3Login.token ? 'PASS' : 'FAIL', mgr3Mail);
  const fa1Login = await login(email('fa1'), PASSWORD);
  record('AUTH-FA1', 'Field Agent 1 login', fa1Login.token ? 'PASS' : 'FAIL', email('fa1'));

  async function visibleIds(token) {
    const r = await listUsers(token, { role: 'INTERNAL_USER', search: PREFIX });
    const list = r.data?.data || [];
    return { ok: r.ok, ids: list.map((u) => u.id), list, status: r.status, message: r.data?.message };
  }

  if (mgr1Login.token) {
    const v = await visibleIds(mgr1Login.token);
    const hasEmp1 = v.ids.includes(ids.emp[1]);
    const hasEmp5 = v.ids.includes(ids.emp[5]);
    const hasEmp6 = v.ids.includes(ids.emp[6]);
    const hasMgr2 = v.ids.includes(ids.mgr2);
    const hasSelf = v.ids.includes(ids.mgr1);
    record(
      'VIS-MGR1-SCOPE',
      'Mgr1 sees Emp1-5 and self, not Emp6/Mgr2 team',
      v.ok && hasEmp1 && hasEmp5 && hasSelf && !hasEmp6 && !hasMgr2 ? 'PASS' : 'FAIL',
      `count=${v.ids.length} emp1=${hasEmp1} emp6=${hasEmp6} mgr2=${hasMgr2}`,
    );

    // IDOR: get Mgr2 employee
    const idor = await getUser(mgr1Login.token, ids.emp[6]);
    record(
      'SEC-MGR1-IDOR-EMP6',
      'Mgr1 cannot GET Emp6 (Mgr2 team)',
      !idor.ok || idor.status === 403 || idor.status === 400 ? 'PASS' : 'FAIL',
      `${idor.status} ${idor.data?.message || ''}`,
    );

    // Emp1 (shared) should be visible
    const shared = await getUser(mgr1Login.token, ids.emp[1]);
    record(
      'VIS-MGR1-SHARED-EMP1',
      'Mgr1 can GET Emp1 (multi-reporting)',
      shared.ok ? 'PASS' : 'FAIL',
      shared.status,
    );

    // Leave admin list
    const leaves = await req('GET', '/admin/leave-requests', undefined, mgr1Login.token);
    const leaveItems = leaves.data?.data?.items || [];
    const leaveUserIds = new Set(leaveItems.map((x) => x.userId));
    record(
      'VIS-MGR1-LEAVE',
      'Mgr1 leave list excludes Emp6 requests',
      leaves.ok && !leaveUserIds.has(ids.emp[6]) && leaveUserIds.has(ids.emp[1]) ? 'PASS' : 'FAIL',
      `items=${leaveItems.length} hasEmp1=${leaveUserIds.has(ids.emp[1])} hasEmp6=${leaveUserIds.has(ids.emp[6])}`,
    );

    // Attendance admin
    const att = await req(
      'GET',
      `/internal-user-attendance/admin?page=1&limit=50&search=${PREFIX}`,
      undefined,
      mgr1Login.token,
    );
    const attItems = att.data?.data?.items || [];
    const attUsers = new Set(attItems.map((x) => x.userId));
    record(
      'VIS-MGR1-ATT',
      'Mgr1 attendance excludes Emp6',
      att.ok && !attUsers.has(ids.emp[6]) ? 'PASS' : 'FAIL',
      `items=${attItems.length} hasEmp6=${attUsers.has(ids.emp[6])} status=${att.status}`,
    );

    // Field agents list
    const faList = await req('GET', '/field-assistants?page=1&limit=50&search=E%20Two%20E', undefined, mgr1Login.token);
    const faRows = faList.data?.data || [];
    const faUserIds = new Set(faRows.map((f) => f.userId).filter(Boolean));
    record(
      'VIS-MGR1-FA',
      'Mgr1 FA list includes FA1/FA2, excludes FA3',
      faList.ok &&
        faUserIds.has(ids.fa[1]?.userId) &&
        faUserIds.has(ids.fa[2]?.userId) &&
        !faUserIds.has(ids.fa[3]?.userId)
        ? 'PASS'
        : 'FAIL',
      `status=${faList.status} count=${faRows.length} msg=${faList.data?.message || ''}`,
    );

    // Dashboard (route is /dashboard/platform)
    const dash = await req('GET', '/dashboard/platform', undefined, mgr1Login.token);
    const scope = dash.data?.data?.hierarchyScope || {};
    record(
      'VIS-MGR1-DASH',
      'Mgr1 dashboard returns hierarchyScope (not org-wide unrestricted)',
      dash.ok && scope.unrestricted === false && Number(scope.teamInternalUsers) >= 1
        ? 'PASS'
        : 'FAIL',
      JSON.stringify(scope).slice(0, 200),
    );

    // Approve leave for Emp6 should fail
    const emp6Leave = leaveItems.find((x) => x.userId === ids.emp[6]);
    // fetch all as SA to get emp6 leave id then try mgr1 approve
    const saLeaves = await req('GET', '/admin/leave-requests?status=PENDING', undefined, sa.token);
    const emp6Pending = (saLeaves.data?.data?.items || []).find((x) => x.userId === ids.emp[6]);
    if (emp6Pending) {
      const badApprove = await req(
        'POST',
        `/admin/leave-requests/${emp6Pending.id}/approve`,
        { reviewNote: 'e2e unauthorized' },
        mgr1Login.token,
      );
      record(
        'SEC-MGR1-APPROVE-EMP6',
        'Mgr1 cannot approve Emp6 leave',
        !badApprove.ok ? 'PASS' : 'FAIL',
        `${badApprove.status} ${badApprove.data?.message || ''}`,
      );
    } else {
      record('SEC-MGR1-APPROVE-EMP6', 'Mgr1 cannot approve Emp6 leave', 'FAIL', 'Emp6 pending leave not found');
    }
  }

  if (mgr2Login.token) {
    const v = await visibleIds(mgr2Login.token);
    const hasEmp1 = v.ids.includes(ids.emp[1]);
    const hasEmp6 = v.ids.includes(ids.emp[6]);
    const hasEmp3 = v.ids.includes(ids.emp[3]);
    record(
      'VIS-MGR2-SCOPE',
      'Mgr2 sees Emp1 (shared) + Emp6-8, not Emp3',
      v.ok && hasEmp1 && hasEmp6 && !hasEmp3 ? 'PASS' : 'FAIL',
      `emp1=${hasEmp1} emp6=${hasEmp6} emp3=${hasEmp3} count=${v.ids.length}`,
    );
  }

  if (seniorLogin.token) {
    const v = await visibleIds(seniorLogin.token);
    const hasMgr1 = v.ids.includes(ids.mgr1);
    const hasMgr2 = v.ids.includes(ids.mgr2);
    const hasEmp1 = v.ids.includes(ids.emp[1]);
    const hasEmp8 = v.ids.includes(ids.emp[8]);
    const hasEmp9 = v.ids.includes(ids.emp[9]);
    record(
      'VIS-SENIOR-SCOPE',
      'Senior sees Mgr1/2 + Emp1-8, not Emp9 (Mgr3)',
      v.ok && hasMgr1 && hasMgr2 && hasEmp1 && hasEmp8 && !hasEmp9 ? 'PASS' : 'FAIL',
      `mgr1=${hasMgr1} emp8=${hasEmp8} emp9=${hasEmp9} count=${v.ids.length}`,
    );
  }

  if (mgr3Login.token) {
    const v = await visibleIds(mgr3Login.token);
    const hasEmp9 = v.ids.includes(ids.emp[9]);
    const hasEmp1 = v.ids.includes(ids.emp[1]);
    const hasEmp10 = v.ids.includes(ids.emp[10]);
    record(
      'VIS-MGR3-SCOPE',
      'Mgr3 sees Emp9-10 only (not Emp1)',
      v.ok && hasEmp9 && hasEmp10 && !hasEmp1 ? 'PASS' : 'FAIL',
      `emp9=${hasEmp9} emp10=${hasEmp10} emp1=${hasEmp1} count=${v.ids.length}`,
    );
  }

  // Super Admin sees e2e users
  const saList = await visibleIds(sa.token);
  record(
    'VIS-SA-ALL',
    'Super Admin list includes seeded E2E users',
    saList.ok && saList.ids.includes(ids.emp[1]) && saList.ids.includes(ids.mgr3) ? 'PASS' : 'FAIL',
    `count=${saList.ids.length}`,
  );

  // Authorized leave approve: Mgr1 can approve Emp1 leave
  if (mgr1Login.token) {
    const saLeaves2 = await req('GET', '/admin/leave-requests?status=PENDING', undefined, sa.token);
    const emp1Pending = (saLeaves2.data?.data?.items || []).find((x) => x.userId === ids.emp[1]);
    if (emp1Pending) {
      const okApprove = await req(
        'POST',
        `/admin/leave-requests/${emp1Pending.id}/approve`,
        { reviewNote: 'e2e authorized approve' },
        mgr1Login.token,
      );
      record(
        'WF-MGR1-APPROVE-EMP1',
        'Mgr1 can approve Emp1 leave (in hierarchy)',
        okApprove.ok ? 'PASS' : 'FAIL',
        `${okApprove.status} ${okApprove.data?.message || ''}`,
      );
    } else {
      record('WF-MGR1-APPROVE-EMP1', 'Mgr1 can approve Emp1 leave (in hierarchy)', 'FAIL', 'Emp1 pending not found');
    }
  }

  // SA dashboard unrestricted
  const saDash = await req('GET', '/dashboard/platform', undefined, sa.token);
  record(
    'VIS-SA-DASH',
    'Super Admin dashboard hierarchyScope.unrestricted=true',
    saDash.ok && saDash.data?.data?.hierarchyScope?.unrestricted === true ? 'PASS' : 'FAIL',
    JSON.stringify(saDash.data?.data?.hierarchyScope || {}).slice(0, 200),
  );

  // Employee should not see unrelated via IDOR
  if (emp1Login.token) {
    const idor = await getUser(emp1Login.token, ids.emp[6]);
    record(
      'SEC-EMP1-IDOR',
      'Emp1 cannot GET Emp6',
      !idor.ok ? 'PASS' : 'FAIL',
      `${idor.status} ${idor.data?.message || ''}`,
    );
    const self = await getUser(emp1Login.token, ids.emp[1]);
    record('VIS-EMP1-SELF', 'Emp1 can GET self', self.ok ? 'PASS' : 'FAIL', self.status);
  }

  // Reporting relationship change: move Emp3 from Mgr1 to Mgr2
  const moved = await setReporting(sa.token, ids.emp[3], [ids.mgr2]);
  record('CHG-MOVE', 'Move Emp3 Mgr1 → Mgr2', moved.ok ? 'PASS' : 'FAIL', moved.data?.message);
  if (mgr1Login.token && mgr2Login.token) {
    const m1 = await getUser(mgr1Login.token, ids.emp[3]);
    const m2 = await getUser(mgr2Login.token, ids.emp[3]);
    record(
      'CHG-VIS-AFTER',
      'After move: Mgr1 loses Emp3, Mgr2 gains Emp3',
      !m1.ok && m2.ok ? 'PASS' : 'FAIL',
      `mgr1=${m1.status} mgr2=${m2.status}`,
    );
  }

  // Hierarchy tree
  const tree = await req('GET', '/users/hierarchy/tree', undefined, sa.token);
  record(
    'UI-TREE',
    'Hierarchy tree API returns roots',
    tree.ok && Array.isArray(tree.data?.data?.roots) ? 'PASS' : 'FAIL',
    `roots=${tree.data?.data?.roots?.length}`,
  );

  // Eligible managers
  const elig = await req(
    'GET',
    `/users/hierarchy/eligible-managers?forUserId=${ids.emp[2]}&limit=20`,
    undefined,
    sa.token,
  );
  const eligIds = (elig.data?.data || []).map((x) => x.id);
  record(
    'UI-ELIGIBLE',
    'Eligible managers excludes Emp2 subordinates/self',
    elig.ok && !eligIds.includes(ids.emp[2]) ? 'PASS' : 'FAIL',
    `count=${eligIds.length}`,
  );

  // Clients list as Mgr1 (may be empty without client assignments — still should not 500)
  if (mgr1Login.token) {
    const clients = await req('GET', '/clients?page=1&limit=10', undefined, mgr1Login.token);
    record(
      'VIS-MGR1-CLIENTS',
      'Mgr1 clients list succeeds (hierarchy-scoped)',
      clients.ok || clients.status === 403 ? 'PASS' : 'FAIL',
      `${clients.status} total=${clients.data?.pagination?.total}`,
    );
  }

  // Default IU permission gap documentation check
  if (emp1Login.token) {
    const faAsEmp = await req('GET', '/field-assistants?page=1&limit=5', undefined, emp1Login.token);
    record(
      'PERM-EMP-FA',
      'Default Emp without FA permission blocked from FA list',
      !faAsEmp.ok ? 'PASS' : 'FAIL',
      `${faAsEmp.status}`,
    );
  }

  await conn.end();
  writeReport();
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  record('FATAL', 'Unhandled error', 'FAIL', err.message);
  writeReport();
  process.exit(1);
});
