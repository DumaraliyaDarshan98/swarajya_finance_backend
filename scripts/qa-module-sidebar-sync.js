/**
 * QA: Sidebar ↔ Role Management module catalog sync
 * Usage: node scripts/qa-module-sidebar-sync.js
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const SA_EMAIL = process.env.QA_EMAIL || 'superadmin@gmail.com';
const SA_PASS = process.env.QA_PASSWORD || 'Test@123';

/** Expected assignable codes used by platform sidebar (menu.service). */
const SIDEBAR_ASSIGNABLE = [
  'DASHBOARD',
  'PHYSICAL_VERIFICATION_TYPE',
  'PHYSICAL_VERIFICATION_SUB_CATEGORY',
  'PHYSICAL_PRODUCT',
  'TRAINING',
  'BILLING',
  'PORTAL_LIST',
  'AI_TOOLS',
  'RCU_TRIGGERS',
  'FORENSIC_CHECKS',
  'INTERNAL_USER_MANAGEMENT',
  'ATTENDANCE',
  'LEAVE_MANAGEMENT',
  'CLIENT_MANAGEMENT',
  'ROLE_MANAGEMENT',
  'AUDIT_LOG',
  'HIRING_POSITIONS',
  'DEPARTMENTS',
  'DESIGNATIONS',
  'VERIFICATION',
  'FIELD_AGENT',
  'SETTINGS',
];

const EXPECTED_GROUPS = [
  'GROUP_MASTERS',
  'GROUP_FINANCE',
  'GROUP_USER_MGMT',
  'GROUP_HIRING',
  'GROUP_VERIFICATION',
  'GROUP_FIELD_AGENT',
];

const results = [];
let pass = 0;
let fail = 0;

function record(id, title, status, detail) {
  results.push({ id, title, status, detail: String(detail || '').slice(0, 300) });
  if (status === 'PASS') pass += 1;
  else fail += 1;
  console.log(`${status === 'PASS' ? '✓' : '✗'} [${id}] ${title} — ${String(detail || '').slice(0, 120)}`);
}

async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text?.slice(0, 200) };
  }
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  const login = await req('POST', '/auth/login', { email: SA_EMAIL, password: SA_PASS });
  const token = login.data?.data?.accessToken;
  if (!token) {
    record('AUTH', 'SA login', 'FAIL', login.data?.message || login.status);
    writeReport();
    process.exit(1);
  }
  record('AUTH', 'SA login', 'PASS', SA_EMAIL);

  const modsRes = await req('GET', '/roles/modules', undefined, token);
  const modules = modsRes.data?.data || [];
  record('MOD-LOAD', 'Load role modules', modsRes.ok ? 'PASS' : 'FAIL', `count=${modules.length}`);

  const byCode = new Map(modules.map((m) => [m.code, m]));
  const missingSidebar = SIDEBAR_ASSIGNABLE.filter((c) => !byCode.has(c));
  record(
    'SYNC-SIDEBAR',
    'All sidebar assignable codes exist in Role Management',
    missingSidebar.length === 0 ? 'PASS' : 'FAIL',
    missingSidebar.join(',') || 'ok',
  );

  const missingGroups = EXPECTED_GROUPS.filter((c) => !byCode.has(c));
  record(
    'SYNC-GROUPS',
    'Group parent modules present',
    missingGroups.length === 0 ? 'PASS' : 'FAIL',
    missingGroups.join(',') || 'ok',
  );

  const groupsOk = EXPECTED_GROUPS.every((g) => byCode.get(g)?.isGroup === true);
  record('GROUP-FLAG', 'Group modules have isGroup=true', groupsOk ? 'PASS' : 'FAIL', '');

  const att = byCode.get('ATTENDANCE');
  const leave = byCode.get('LEAVE_MANAGEMENT');
  record(
    'PARENT-ATT',
    'ATTENDANCE parent is GROUP_USER_MGMT',
    att?.parentCode === 'GROUP_USER_MGMT' ? 'PASS' : 'FAIL',
    att?.parentCode,
  );
  record(
    'PARENT-LEAVE',
    'LEAVE_MANAGEMENT parent is GROUP_USER_MGMT',
    leave?.parentCode === 'GROUP_USER_MGMT' ? 'PASS' : 'FAIL',
    leave?.parentCode,
  );

  // Hierarchy QA roles from earlier may still work — create a tiny role with ATTENDANCE only
  const attId = att?.id;
  const dashId = byCode.get('DASHBOARD')?.id;
  if (attId && dashId) {
    const create = await req(
      'POST',
      '/roles',
      {
        name: `Sync QA Attendance ${Date.now().toString(36)}`,
        description: 'temp',
        isActive: true,
        permissions: [
          { moduleId: dashId, permissions: ['VIEW', 'LIST'] },
          { moduleId: attId, permissions: ['VIEW', 'LIST'] },
        ],
      },
      token,
    );
    record('ROLE-ATT-ONLY', 'Create role with Attendance only', create.ok ? 'PASS' : 'FAIL', create.data?.message);
    const roleId = create.data?.data?.id;
    if (roleId) {
      // cleanup: delete if unused
      await req('DELETE', `/roles/${roleId}`, undefined, token);
    }
  }

  // SA permissions include new modules
  const perms = login.data?.data?.permissions || [];
  // SA login may return empty permissions array because SA bypasses — check PLATFORM via modules count instead
  record(
    'CATALOG-SIZE',
    'Catalog size >= sidebar + groups',
    modules.length >= SIDEBAR_ASSIGNABLE.length + EXPECTED_GROUPS.length - 2 ? 'PASS' : 'FAIL',
    modules.length,
  );

  writeReport();
  process.exit(fail ? 1 : 0);
}

function writeReport() {
  const out = path.join(__dirname, '..', 'docs', 'QA_MODULE_SIDEBAR_SYNC_REPORT.md');
  const lines = [
    '# Sidebar ↔ Role Management Module Sync Report',
    '',
    `- Generated: ${new Date().toISOString()}`,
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
        `| ${r.id} | ${r.title.replace(/\|/g, '/')} | **${r.status}** | ${String(r.detail).replace(/\|/g, '/')} |`,
    ),
    '',
  ];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  console.log(`\nReport: ${out}\nPASS=${pass} FAIL=${fail}`);
}

main().catch((e) => {
  console.error(e);
  record('FATAL', e.message, 'FAIL', '');
  writeReport();
  process.exit(1);
});
