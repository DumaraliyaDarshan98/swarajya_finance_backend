/**
 * E2E QA: Role Management + Module-Based Access Control
 * Creates isolated role_e2e_* roles/users only. Does not delete production data.
 *
 * Module mapping (product catalog has no separate Attendance/Leave/Reports codes):
 *   Employee Management → INTERNAL_USER_MANAGEMENT
 *   Attendance (IU admin) + Leave Approvals → INTERNAL_USER_MANAGEMENT
 *   Field Agent Attendance → FIELD_AGENT
 *   Reports → AUDIT_LOG
 *
 * Usage: node scripts/qa-role-module-e2e.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const SA_EMAIL = process.env.QA_EMAIL || 'superadmin@gmail.com';
const SA_PASS = process.env.QA_PASSWORD || 'Test@123';
const PREFIX = 'role_e2e';
const PASSWORD = 'Test@1234';
const RUN_ID = Date.now().toString(36);

const results = [];
let pass = 0;
let fail = 0;

const state = {
  modulesByCode: {},
  roles: {},
  users: {},
};

function record(caseId, title, status, detail) {
  results.push({ caseId, title, status, detail: String(detail || '').slice(0, 500) });
  if (status === 'PASS') pass += 1;
  else fail += 1;
  console.log(
    `${status === 'PASS' ? '✓' : '✗'} [${caseId}] ${title}${
      detail ? ' — ' + String(detail).slice(0, 140) : ''
    }`,
  );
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

function nameOf(label) {
  // Include run id so re-runs do not collide with unique role names.
  return `Role E2E ${label} ${RUN_ID}`;
}

/** IU fullName DTO allows letters/spaces only (no digits). */
function userNameOf(label) {
  return `Role Two E ${label}`;
}

async function findRoleByName(token, name) {
  const r = await req('GET', `/roles?page=1&limit=100&search=${encodeURIComponent(name)}`, undefined, token);
  const list = r.data?.data || [];
  return list.find((x) => x.name === name) || null;
}

async function ensureRole(token, label, description, moduleCodes) {
  const name = nameOf(label);
  const created = await createRole(token, name, description, moduleCodes);
  if (created.ok) {
    return { ok: true, id: created.data?.data?.id, reused: false, raw: created };
  }
  // If duplicate from a partial prior run, locate and reuse/update.
  const existing = await findRoleByName(token, name);
  if (existing?.id) {
    const patched = await patchRole(token, existing.id, {
      description,
      isActive: true,
      permissions: moduleCodes.map((code) => crudFor(state.modulesByCode[code])),
    });
    return {
      ok: patched.ok,
      id: existing.id,
      reused: true,
      raw: patched.ok ? patched : created,
    };
  }
  return { ok: false, id: null, reused: false, raw: created };
}

function permCodes(permissions) {
  return new Set((permissions || []).map((p) => p.moduleCode));
}

function hasModule(permissions, code) {
  return permCodes(permissions).has(code);
}

function expectedExact(permissions, expectedCodes) {
  const actual = permCodes(permissions);
  const missing = expectedCodes.filter((c) => !actual.has(c));
  const extra = [...actual].filter((c) => !expectedCodes.includes(c));
  return { ok: missing.length === 0 && extra.length === 0, missing, extra, actual: [...actual] };
}

function crudFor(moduleId) {
  return { moduleId, permissions: ['VIEW', 'LIST', 'ADD', 'EDIT'] };
}

function viewListFor(moduleId) {
  return { moduleId, permissions: ['VIEW', 'LIST'] };
}

async function db() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || process.env.DB_DATABASE,
  });
}

async function createRole(token, name, description, moduleCodes, actions = 'crud') {
  const permissions = moduleCodes.map((code) => {
    const id = state.modulesByCode[code];
    if (!id) throw new Error(`Unknown module ${code}`);
    return actions === 'view' ? viewListFor(id) : crudFor(id);
  });
  return req(
    'POST',
    '/roles',
    { name, description, isActive: true, permissions },
    token,
  );
}

async function patchRole(token, roleId, body) {
  return req('PATCH', `/roles/${roleId}`, body, token);
}

async function createIU(token, fullName, mail, customRoleId) {
  return req(
    'POST',
    '/users',
    {
      fullName,
      email: mail,
      password: PASSWORD,
      employeeType: 'FULL_TIME',
      mobileNumber: '9876543210',
      educationDetails: 'Role E2E',
      flatPlotNo: '1',
      addressLine1: 'E2E Street',
      addressLine2: 'E2E Area',
      landmark: 'E2E',
      country: 'India',
      state: 'Gujarat',
      city: 'Ahmedabad',
      pincode: '380001',
      joiningDate: '2024-01-15',
      customRoleId,
    },
    token,
  );
}

function writeReport() {
  const out = path.join(__dirname, '..', 'docs', 'QA_ROLE_MODULE_E2E_REPORT.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const lines = [
    '# Role & Module Access Control E2E Report',
    '',
    `- Generated: ${new Date().toISOString()}`,
    `- Run ID: ${RUN_ID}`,
    `- Base URL: ${BASE}`,
    `- Passed: ${pass}`,
    `- Failed: ${fail}`,
    `- Total: ${results.length}`,
    '',
    '## Module mapping used',
    '',
    '| Requested concept | Catalog code |',
    '|---|---|',
    '| Dashboard | DASHBOARD |',
    '| Employee Management | INTERNAL_USER_MANAGEMENT |',
    '| Attendance / Leave Approvals (IU) | INTERNAL_USER_MANAGEMENT |',
    '| Field Agent Management / FA Attendance | FIELD_AGENT |',
    '| Client Management | CLIENT_MANAGEMENT |',
    '| Reports | AUDIT_LOG |',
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
  ];
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  console.log(`\nReport: ${out}`);
  console.log(`PASS=${pass} FAIL=${fail} TOTAL=${results.length}`);
}

async function main() {
  console.log(`\n=== Role/Module E2E ${RUN_ID} ===\n`);

  const sa = await login(SA_EMAIL, SA_PASS);
  if (!sa.token) {
    record('AUTH-SA', 'Super Admin login', 'FAIL', sa.raw?.data?.message || sa.raw?.status);
    writeReport();
    process.exit(1);
  }
  record('AUTH-SA', 'Super Admin login', 'PASS', SA_EMAIL);

  // Modules catalog
  const mods = await req('GET', '/roles/modules', undefined, sa.token);
  const modules = mods.data?.data || [];
  record('MOD-CATALOG', 'Load modules catalog', mods.ok && modules.length ? 'PASS' : 'FAIL', `${modules.length}`);
  for (const m of modules) state.modulesByCode[m.code] = m.id;

  const requiredCodes = [
    'DASHBOARD',
    'INTERNAL_USER_MANAGEMENT',
    'CLIENT_MANAGEMENT',
    'FIELD_AGENT',
    'AUDIT_LOG',
    'ROLE_MANAGEMENT',
    'SETTINGS',
    'VERIFICATION',
  ];
  const missingMods = requiredCodes.filter((c) => !state.modulesByCode[c]);
  record(
    'MOD-REQUIRED',
    'Required modules present in catalog',
    missingMods.length === 0 ? 'PASS' : 'FAIL',
    missingMods.join(',') || 'ok',
  );

  // Note: no dedicated ATTENDANCE / LEAVE / REPORTS codes
  record(
    'MOD-GAP-NOTE',
    'No separate ATTENDANCE/LEAVE/REPORTS module codes (mapped to IUM/FIELD_AGENT/AUDIT_LOG)',
    !state.modulesByCode.ATTENDANCE && !state.modulesByCode.LEAVE_MANAGEMENT ? 'PASS' : 'FAIL',
    'documented mapping',
  );

  // ---- Role CRUD ----
  const emptyName = await createRole(sa.token, '', 'empty', ['DASHBOARD']);
  record(
    'ROLE-EMPTY-NAME',
    'Reject empty role name',
    !emptyName.ok ? 'PASS' : 'FAIL',
    `${emptyName.status} ${emptyName.data?.message || JSON.stringify(emptyName.data?.message || emptyName.data)}`,
  );

  const rAdmin = await ensureRole(
    sa.token,
    'Admin Manager',
    'E2E Admin Manager',
    ['DASHBOARD', 'INTERNAL_USER_MANAGEMENT'],
  );
  state.roles.admin = rAdmin.id;
  record('ROLE-CREATE-ADMIN', 'Create Admin Manager role', rAdmin.ok ? 'PASS' : 'FAIL', state.roles.admin || rAdmin.raw?.data?.message);

  const rClient = await ensureRole(
    sa.token,
    'Client Manager',
    'E2E Client Manager',
    ['DASHBOARD', 'CLIENT_MANAGEMENT', 'AUDIT_LOG'],
  );
  state.roles.client = rClient.id;
  record('ROLE-CREATE-CLIENT', 'Create Client Manager role', rClient.ok ? 'PASS' : 'FAIL', state.roles.client || rClient.raw?.data?.message);

  const rHr = await ensureRole(
    sa.token,
    'HR Manager',
    'E2E HR Manager',
    ['DASHBOARD', 'INTERNAL_USER_MANAGEMENT', 'AUDIT_LOG'],
  );
  state.roles.hr = rHr.id;
  record('ROLE-CREATE-HR', 'Create HR Manager role', rHr.ok ? 'PASS' : 'FAIL', state.roles.hr || rHr.raw?.data?.message);

  const rFa = await ensureRole(
    sa.token,
    'Field Agent Manager',
    'E2E FA Manager',
    ['DASHBOARD', 'FIELD_AGENT'],
  );
  state.roles.fa = rFa.id;
  record('ROLE-CREATE-FA', 'Create Field Agent Manager role', rFa.ok ? 'PASS' : 'FAIL', state.roles.fa || rFa.raw?.data?.message);

  // Duplicate name
  const dup = await createRole(sa.token, nameOf('Admin Manager'), 'dup', ['DASHBOARD']);
  record(
    'ROLE-DUP-NAME',
    'Duplicate role name handling',
    !dup.ok ? 'PASS' : 'FAIL',
    `${dup.status} ${dup.data?.message || 'created-anyway id=' + (dup.data?.data?.id || '')}`,
  );

  // Role with zero modules
  const emptyPerms = await req(
    'POST',
    '/roles',
    {
      name: nameOf('Empty Modules'),
      description: 'no modules',
      isActive: true,
      permissions: [],
    },
    sa.token,
  );
  state.roles.empty = emptyPerms.data?.data?.id;
  record(
    'ROLE-EMPTY-PERMS',
    'Create role with zero modules',
    emptyPerms.ok ? 'PASS' : 'FAIL',
    state.roles.empty || emptyPerms.data?.message,
  );

  if (!state.roles.admin || !state.roles.client || !state.roles.hr || !state.roles.fa) {
    record('SETUP-ABORT', 'Required roles missing — abort before user seeding', 'FAIL', JSON.stringify(state.roles));
    writeReport();
    process.exit(1);
  }

  // Verify DB permissions for Client Manager
  const conn = await db();
  const [dbPerms] = await conn.query(
    `SELECT m.code, rp.permission
     FROM role_permissions rp
     JOIN app_modules m ON m.id = rp.module_id
     WHERE rp.role_id = ?`,
    [state.roles.client],
  );
  const dbCodes = new Set(dbPerms.map((r) => r.code));
  record(
    'ROLE-DB-PERMS',
    'Client Manager modules saved in DB',
    dbCodes.has('CLIENT_MANAGEMENT') && dbCodes.has('AUDIT_LOG') && dbCodes.has('DASHBOARD')
      ? 'PASS'
      : 'FAIL',
    [...dbCodes].join(','),
  );

  // Edit role: add VERIFICATION to FA manager then remove
  const addVer = await patchRole(sa.token, state.roles.fa, {
    permissions: [
      crudFor(state.modulesByCode.DASHBOARD),
      crudFor(state.modulesByCode.FIELD_AGENT),
      viewListFor(state.modulesByCode.VERIFICATION),
    ],
  });
  record('ROLE-EDIT-ADD', 'Add VERIFICATION to FA Manager', addVer.ok ? 'PASS' : 'FAIL', addVer.data?.message);
  const [dbFa1] = await conn.query(
    `SELECT m.code FROM role_permissions rp JOIN app_modules m ON m.id = rp.module_id WHERE rp.role_id = ?`,
    [state.roles.fa],
  );
  record(
    'ROLE-EDIT-ADD-DB',
    'FA Manager DB includes VERIFICATION after edit',
    dbFa1.some((r) => r.code === 'VERIFICATION') ? 'PASS' : 'FAIL',
    dbFa1.map((r) => r.code).join(','),
  );
  const remVer = await patchRole(sa.token, state.roles.fa, {
    permissions: [
      crudFor(state.modulesByCode.DASHBOARD),
      crudFor(state.modulesByCode.FIELD_AGENT),
    ],
  });
  record('ROLE-EDIT-REMOVE', 'Remove VERIFICATION from FA Manager', remVer.ok ? 'PASS' : 'FAIL', remVer.data?.message);

  // Deactivation of empty role is deferred until after a user is assigned (edge-case test).

  // ---- Users ----
  const uAdmin = await createIU(sa.token, userNameOf('Admin User'), email('admin'), state.roles.admin);
  state.users.admin = { id: uAdmin.data?.data?.id, email: email('admin') };
  record('USER-CREATE-ADMIN', 'Create Admin Manager user', uAdmin.ok ? 'PASS' : 'FAIL', state.users.admin.id || JSON.stringify(uAdmin.data).slice(0, 200));

  const uClient = await createIU(sa.token, userNameOf('Client User'), email('client'), state.roles.client);
  state.users.client = { id: uClient.data?.data?.id, email: email('client') };
  record('USER-CREATE-CLIENT', 'Create Client Manager user', uClient.ok ? 'PASS' : 'FAIL', state.users.client.id || JSON.stringify(uClient.data).slice(0, 200));

  const uHr = await createIU(sa.token, userNameOf('HR User'), email('hr'), state.roles.hr);
  state.users.hr = { id: uHr.data?.data?.id, email: email('hr') };
  record('USER-CREATE-HR', 'Create HR Manager user', uHr.ok ? 'PASS' : 'FAIL', state.users.hr.id || JSON.stringify(uHr.data).slice(0, 200));

  const uFa = await createIU(sa.token, userNameOf('FA User'), email('fa'), state.roles.fa);
  state.users.fa = { id: uFa.data?.data?.id, email: email('fa') };
  record('USER-CREATE-FA', 'Create Field Agent Manager user', uFa.ok ? 'PASS' : 'FAIL', state.users.fa.id || JSON.stringify(uFa.data).slice(0, 200));

  const uHr2 = await createIU(sa.token, userNameOf('HR User Two'), email('hr2'), state.roles.hr);
  state.users.hr2 = { id: uHr2.data?.data?.id, email: email('hr2') };
  record('USER-CREATE-HR2', 'Create second HR Manager user (same role)', uHr2.ok ? 'PASS' : 'FAIL', state.users.hr2.id || JSON.stringify(uHr2.data).slice(0, 200));

  const uNoRole = await createIU(sa.token, userNameOf('No Role User'), email('norole'), null);
  state.users.norole = { id: uNoRole.data?.data?.id, email: email('norole') };
  record('USER-CREATE-NOROLE', 'Create user without custom role', uNoRole.ok ? 'PASS' : 'FAIL', state.users.norole.id || JSON.stringify(uNoRole.data).slice(0, 200));

  if (!state.users.admin?.id || !state.users.client?.id || !state.users.hr?.id || !state.users.fa?.id) {
    record('SETUP-ABORT-USERS', 'Required users missing — abort', 'FAIL', JSON.stringify(state.users));
    await conn.end();
    writeReport();
    process.exit(1);
  }

  // DB role assignment
  const [uRows] = await conn.query(`SELECT id, custom_role_id FROM users WHERE id = ?`, [
    state.users.client.id,
  ]);
  record(
    'USER-DB-ROLE',
    'Client user custom_role_id stored',
    uRows[0]?.custom_role_id === state.roles.client ? 'PASS' : 'FAIL',
    uRows[0]?.custom_role_id,
  );

  // ---- Login permission matrices ----
  const loginChecks = [
    {
      key: 'admin',
      label: 'Admin Manager',
      expected: ['DASHBOARD', 'INTERNAL_USER_MANAGEMENT'],
    },
    {
      key: 'client',
      label: 'Client Manager',
      expected: ['DASHBOARD', 'CLIENT_MANAGEMENT', 'AUDIT_LOG'],
    },
    {
      key: 'hr',
      label: 'HR Manager',
      expected: ['DASHBOARD', 'INTERNAL_USER_MANAGEMENT', 'AUDIT_LOG'],
    },
    {
      key: 'fa',
      label: 'Field Agent Manager',
      expected: ['DASHBOARD', 'FIELD_AGENT'],
    },
  ];

  const sessions = {};
  for (const c of loginChecks) {
    const s = await login(state.users[c.key].email, PASSWORD);
    sessions[c.key] = s;
    record(`LOGIN-${c.key.toUpperCase()}`, `${c.label} login`, s.token ? 'PASS' : 'FAIL', state.users[c.key].email);
    if (!s.token) continue;
    const check = expectedExact(s.permissions, c.expected);
    record(
      `PERM-${c.key.toUpperCase()}`,
      `${c.label} login permissions exact match`,
      check.ok ? 'PASS' : 'FAIL',
      `actual=[${check.actual}] missing=[${check.missing}] extra=[${check.extra}]`,
    );
  }

  // Same role → same perms
  const hr2 = await login(state.users.hr2.email, PASSWORD);
  sessions.hr2 = hr2;
  if (sessions.hr?.token && hr2.token) {
    const a = [...permCodes(sessions.hr.permissions)].sort().join(',');
    const b = [...permCodes(hr2.permissions)].sort().join(',');
    record('PERM-SAME-ROLE', 'Two HR users get identical module sets', a === b ? 'PASS' : 'FAIL', `a=${a} b=${b}`);
  }

  // Default IU without custom role
  const noRole = await login(state.users.norole.email, PASSWORD);
  sessions.norole = noRole;
  if (noRole.token) {
    const codes = permCodes(noRole.permissions);
    record(
      'PERM-DEFAULT-IU',
      'Default IU only DASHBOARD + CLIENT_MANAGEMENT',
      codes.has('DASHBOARD') &&
        codes.has('CLIENT_MANAGEMENT') &&
        !codes.has('INTERNAL_USER_MANAGEMENT') &&
        !codes.has('FIELD_AGENT')
        ? 'PASS'
        : 'FAIL',
      [...codes].join(','),
    );
  }

  // ---- API authorization ----
  async function expectForbidden(caseId, title, session, method, urlPath, body) {
    if (!session?.token) {
      record(caseId, title, 'FAIL', 'no token');
      return;
    }
    const r = await req(method, urlPath, body, session.token);
    record(
      caseId,
      title,
      !r.ok && (r.status === 403 || r.status === 401) ? 'PASS' : 'FAIL',
      `${r.status} ${r.data?.message || ''}`,
    );
  }

  async function expectOk(caseId, title, session, method, urlPath, body) {
    if (!session?.token) {
      record(caseId, title, 'FAIL', 'no token');
      return;
    }
    const r = await req(method, urlPath, body, session.token);
    record(caseId, title, r.ok ? 'PASS' : 'FAIL', `${r.status} ${r.data?.message || ''}`);
  }

  // Client Manager should access clients, not employees/FA/roles
  await expectOk('API-CLIENT-CLIENTS', 'Client Mgr GET /clients allowed', sessions.client, 'GET', '/clients?page=1&limit=5');
  await expectForbidden(
    'API-CLIENT-USERS-LIST',
    'Client Mgr GET /users (employees) blocked',
    sessions.client,
    'GET',
    '/users?page=1&limit=5&role=INTERNAL_USER',
  );
  await expectForbidden(
    'API-CLIENT-USERS-CREATE',
    'Client Mgr POST /users blocked',
    sessions.client,
    'POST',
    '/users',
    {
      fullName: 'Should Fail',
      email: email('shouldfail'),
      password: PASSWORD,
    },
  );
  await expectForbidden(
    'API-CLIENT-FA',
    'Client Mgr GET /field-assistants blocked',
    sessions.client,
    'GET',
    '/field-assistants?page=1&limit=5',
  );
  await expectForbidden(
    'API-CLIENT-ROLES',
    'Client Mgr GET /roles blocked',
    sessions.client,
    'GET',
    '/roles?page=1&limit=5',
  );
  await expectForbidden(
    'API-CLIENT-LEAVE-ADMIN',
    'Client Mgr GET /admin/leave-requests blocked',
    sessions.client,
    'GET',
    '/admin/leave-requests',
  );
  await expectForbidden(
    'API-CLIENT-ATT-ADMIN',
    'Client Mgr GET /internal-user-attendance/admin blocked',
    sessions.client,
    'GET',
    '/internal-user-attendance/admin?page=1&limit=5',
  );
  await expectOk(
    'API-CLIENT-AUDIT',
    'Client Mgr GET audit (reports) allowed',
    sessions.client,
    'GET',
    '/audit-logs?page=1&limit=5',
  );

  // Admin Manager: employees ok, clients/FA/roles blocked
  await expectOk(
    'API-ADMIN-USERS',
    'Admin Mgr GET /users allowed',
    sessions.admin,
    'GET',
    '/users?page=1&limit=5&role=INTERNAL_USER',
  );
  await expectForbidden(
    'API-ADMIN-CLIENTS',
    'Admin Mgr GET /clients blocked',
    sessions.admin,
    'GET',
    '/clients?page=1&limit=5',
  );
  await expectForbidden(
    'API-ADMIN-FA',
    'Admin Mgr GET /field-assistants blocked',
    sessions.admin,
    'GET',
    '/field-assistants?page=1&limit=5',
  );
  await expectOk(
    'API-ADMIN-LEAVE',
    'Admin Mgr GET leave admin allowed',
    sessions.admin,
    'GET',
    '/admin/leave-requests',
  );
  await expectOk(
    'API-ADMIN-ATT',
    'Admin Mgr GET attendance admin allowed',
    sessions.admin,
    'GET',
    '/internal-user-attendance/admin?page=1&limit=5',
  );

  // FA Manager
  await expectOk('API-FA-LIST', 'FA Mgr GET field-assistants allowed', sessions.fa, 'GET', '/field-assistants?page=1&limit=5');
  await expectForbidden(
    'API-FA-CLIENTS',
    'FA Mgr GET /clients blocked',
    sessions.fa,
    'GET',
    '/clients?page=1&limit=5',
  );
  await expectForbidden(
    'API-FA-ROLES',
    'FA Mgr GET /roles blocked',
    sessions.fa,
    'GET',
    '/roles?page=1&limit=5',
  );

  // Unauthorized role create
  await expectForbidden(
    'API-ADMIN-CREATE-ROLE',
    'Admin Mgr POST /roles blocked',
    sessions.admin,
    'POST',
    '/roles',
    {
      name: nameOf('Hack Role'),
      permissions: [viewListFor(state.modulesByCode.DASHBOARD)],
    },
  );

  // ---- Role permission update + re-login ----
  // Remove AUDIT_LOG from Client Manager, add VERIFICATION
  const updClient = await patchRole(sa.token, state.roles.client, {
    permissions: [
      viewListFor(state.modulesByCode.DASHBOARD),
      crudFor(state.modulesByCode.CLIENT_MANAGEMENT),
      viewListFor(state.modulesByCode.VERIFICATION),
    ],
  });
  record('ROLE-UPD-CLIENT', 'Update Client Manager modules (drop AUDIT, add VERIFICATION)', updClient.ok ? 'PASS' : 'FAIL', updClient.data?.message);

  // Stale session still has old token/permissions in JWT? Permissions are NOT in JWT — loaded from DB on each guard check.
  // Login payload permissions are cached client-side until re-login.
  const staleLoginPerms = sessions.client.permissions;
  const stillHasAuditInCached = hasModule(staleLoginPerms, 'AUDIT_LOG');
  record(
    'PERM-STALE-CACHE',
    'Cached login permissions still show AUDIT_LOG until re-login (expected FE cache behavior)',
    stillHasAuditInCached ? 'PASS' : 'FAIL',
    [...permCodes(staleLoginPerms)].join(','),
  );

  // API should enforce NEW permissions immediately (DB-backed)
  await expectForbidden(
    'API-STALE-AUDIT',
    'After role edit, Client Mgr audit API blocked immediately',
    sessions.client,
    'GET',
    '/audit-logs?page=1&limit=5',
  );
  await expectOk(
    'API-STALE-CLIENTS',
    'After role edit, Client Mgr clients still allowed',
    sessions.client,
    'GET',
    '/clients?page=1&limit=5',
  );

  const reClient = await login(state.users.client.email, PASSWORD);
  const reCheck = expectedExact(reClient.permissions, [
    'DASHBOARD',
    'CLIENT_MANAGEMENT',
    'VERIFICATION',
  ]);
  record(
    'PERM-RELOGIN-CLIENT',
    'Re-login Client Mgr reflects updated modules',
    reCheck.ok ? 'PASS' : 'FAIL',
    `actual=[${reCheck.actual}]`,
  );
  sessions.client = reClient;

  // Restore Client Manager for later tests
  await patchRole(sa.token, state.roles.client, {
    permissions: [
      viewListFor(state.modulesByCode.DASHBOARD),
      crudFor(state.modulesByCode.CLIENT_MANAGEMENT),
      viewListFor(state.modulesByCode.AUDIT_LOG),
    ],
  });

  // ---- Role reassignment: Client user → HR role ----
  const reassign = await req(
    'PATCH',
    `/users/${state.users.client.id}`,
    { customRoleId: state.roles.hr },
    sa.token,
  );
  record('USER-REASSIGN', 'Reassign Client user → HR Manager role', reassign.ok ? 'PASS' : 'FAIL', reassign.data?.message);

  const afterRe = await login(state.users.client.email, PASSWORD);
  const reHr = expectedExact(afterRe.permissions, [
    'DASHBOARD',
    'INTERNAL_USER_MANAGEMENT',
    'AUDIT_LOG',
  ]);
  record(
    'PERM-REASSIGN',
    'After reassignment, login returns HR modules (not Client)',
    reHr.ok ? 'PASS' : 'FAIL',
    `actual=[${reHr.actual}]`,
  );
  await expectForbidden(
    'API-REASSIGN-CLIENTS',
    'Reassigned user cannot GET /clients',
    afterRe,
    'GET',
    '/clients?page=1&limit=5',
  );
  await expectOk(
    'API-REASSIGN-USERS',
    'Reassigned user can GET /users',
    afterRe,
    'GET',
    '/users?page=1&limit=5&role=INTERNAL_USER',
  );

  // Changing HR role should affect both HR users
  const hrPatch = await patchRole(sa.token, state.roles.hr, {
    permissions: [
      viewListFor(state.modulesByCode.DASHBOARD),
      crudFor(state.modulesByCode.INTERNAL_USER_MANAGEMENT),
    ],
  });
  record('ROLE-UPD-HR-SHARED', 'Remove AUDIT_LOG from shared HR role', hrPatch.ok ? 'PASS' : 'FAIL', hrPatch.data?.message);
  const hr1b = await login(state.users.hr.email, PASSWORD);
  const hr2b = await login(state.users.hr2.email, PASSWORD);
  record(
    'PERM-SHARED-UPDATE',
    'Both HR users lose AUDIT_LOG after shared role edit',
    !hasModule(hr1b.permissions, 'AUDIT_LOG') && !hasModule(hr2b.permissions, 'AUDIT_LOG')
      ? 'PASS'
      : 'FAIL',
    `hr1=[${[...permCodes(hr1b.permissions)]}] hr2=[${[...permCodes(hr2b.permissions)]}]`,
  );

  // Inactive role edge cases
  if (state.roles.empty && state.users.norole?.id) {
    const assignEmpty = await req(
      'PATCH',
      `/users/${state.users.norole.id}`,
      { customRoleId: state.roles.empty },
      sa.token,
    );
    record(
      'USER-ASSIGN-EMPTY-ROLE',
      'Assign active empty-modules role to user',
      assignEmpty.ok ? 'PASS' : 'FAIL',
      assignEmpty.data?.message || assignEmpty.status,
    );

    const deact = await patchRole(sa.token, state.roles.empty, { isActive: false });
    record('ROLE-DEACTIVATE', 'Deactivate role while assigned to user', deact.ok ? 'PASS' : 'FAIL', deact.data?.message);

    const inactiveLogin = await login(state.users.norole.email, PASSWORD);
    const codes = permCodes(inactiveLogin.permissions);
    record(
      'PERM-INACTIVE-ROLE',
      'Inactive assigned role yields no elevated modules (no CLIENT/FA/IUM)',
      inactiveLogin.token &&
        !codes.has('CLIENT_MANAGEMENT') &&
        !codes.has('FIELD_AGENT') &&
        !codes.has('INTERNAL_USER_MANAGEMENT')
        ? 'PASS'
        : 'FAIL',
      [...codes].join(','),
    );

    const assignInactive = await req(
      'PATCH',
      `/users/${state.users.admin.id}`,
      { customRoleId: state.roles.empty },
      sa.token,
    );
    record(
      'USER-ASSIGN-INACTIVE-BLOCKED',
      'Cannot assign already-inactive role to a user',
      !assignInactive.ok ? 'PASS' : 'FAIL',
      `${assignInactive.status} ${assignInactive.data?.message || ''}`,
    );
  }

  // Delete role assigned to users should fail
  const delHr = await req('DELETE', `/roles/${state.roles.hr}`, undefined, sa.token);
  record(
    'ROLE-DEL-ASSIGNED',
    'Cannot delete role assigned to users',
    !delHr.ok && delHr.status === 409 ? 'PASS' : 'FAIL',
    `${delHr.status} ${delHr.data?.message || ''}`,
  );

  // Invalid role id
  const badRole = await req('GET', '/roles/00000000-0000-4000-8000-000000009999', undefined, sa.token);
  record(
    'ROLE-INVALID-ID',
    'Invalid role id returns 404',
    badRole.status === 404 ? 'PASS' : 'FAIL',
    `${badRole.status}`,
  );

  // Dashboard access
  await expectOk('API-ADMIN-DASH', 'Admin Mgr dashboard allowed', sessions.admin, 'GET', '/dashboard/platform');
  await expectOk('API-FA-DASH', 'FA Mgr dashboard allowed', sessions.fa, 'GET', '/dashboard/platform');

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
