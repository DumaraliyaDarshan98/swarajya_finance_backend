/**
 * Physical Verification — full workflow E2E (API level, real hierarchy).
 *
 * Builds an isolated org through the APIs and checks the 12 workflow scenarios:
 *   T1 (team leader) ← S1 (sampler for C1), S2 (sampler for C2 + C3)
 *   F1 (field agent) → S1, F2 (field agent) → S2
 *   V1 (internal user with view-only PV rights) → T1
 *
 * Users/clients: emails `pve2e.*.<run>@example.test`; cases: request number `QA-TEST-PVE2E-<run>-*`.
 * Field agents are seeded directly in the DB (the FA onboarding form is out of scope), and client
 * login passwords are set in the DB because client creation emails a random password.
 *
 * Usage: node scripts/qa-pv-workflow-e2e.js
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const SA_EMAIL = process.env.QA_EMAIL || 'superadmin@gmail.com';
const SA_PASS = process.env.QA_PASSWORD || 'Test@123';
const PASSWORD = 'Test@1234';
const RUN = Date.now().toString(36);
const REQ_PREFIX = `QA-TEST-PVE2E-${RUN.toUpperCase()}`;
const PD_TYPE = 'dc520922-10c8-4827-b06b-ea5053d9978a';
const PD_SUB = '92268d8d-d989-434a-9cae-cf0cd13698c1';

// Ahmedabad points used for pinned addresses and agent GPS.
const AMD = { lat: 23.0225, lng: 72.5714 };
const NEAR_200M = { lat: 23.0243, lng: 72.5714 }; // ~200 m north of AMD
const FAR_6KM = { lat: 23.0765, lng: 72.5714 }; // ~6 km north of AMD

const results = [];
const tok = {};
const ids = { users: {}, clients: {}, cases: {} };

function record(scenario, id, title, ok, detail = '') {
  results.push({ scenario, id, title, status: ok ? 'PASS' : 'FAIL', detail: String(detail ?? '').slice(0, 400) });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${title}${detail ? ' — ' + String(detail).slice(0, 180) : ''}`);
}

async function req(method, p, body, who) {
  const headers = { 'Content-Type': 'application/json' };
  if (who) headers.Authorization = `Bearer ${tok[who]}`;
  const r = await fetch(BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let d;
  try { d = t ? JSON.parse(t) : null; } catch { d = { raw: t.slice(0, 300) }; }
  return { s: r.status, ok: r.ok, d, msg: Array.isArray(d?.message) ? d.message.join('; ') : d?.message };
}

// 1×1 PNG used as the attendance selfie.
const SELFIE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function checkIn(who, fields) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append('selfie', new Blob([SELFIE_PNG], { type: 'image/png' }), 'selfie.png');
  const r = await fetch(`${BASE}/field-agent-attendance/me/check-in`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok[who]}` },
    body: form,
  });
  const t = await r.text();
  let d;
  try { d = t ? JSON.parse(t) : null; } catch { d = { raw: t.slice(0, 300) }; }
  return { s: r.status, ok: r.ok, d, msg: Array.isArray(d?.message) ? d.message.join('; ') : d?.message };
}

const rows = (d) => d?.data?.items || d?.data?.data || d?.data?.rows || (Array.isArray(d?.data) ? d.data : []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mail = (slug) => `pve2e.${slug}.${RUN}@example.test`;

async function db() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || process.env.DB_DATABASE,
  });
}

async function login(who, email, password = PASSWORD) {
  const r = await req('POST', '/auth/login', { email, password });
  tok[who] = r.d?.data?.accessToken || null;
  return { ok: !!tok[who], user: r.d?.data?.user, msg: r.msg };
}

// ── Setup helpers ──────────────────────────────────────────────────────────

async function createPvRole(name, perms) {
  const mods = await req('GET', '/roles/modules', undefined, 'sa');
  const modules = mods.d?.data || [];
  const byCode = new Map(modules.map((m) => [m.code, m.id]));
  const permissions = Object.entries(perms)
    .filter(([code]) => byCode.has(code))
    .map(([code, p]) => ({ moduleId: byCode.get(code), permissions: p }));
  const r = await req('POST', '/roles', { name, description: 'PV workflow E2E — safe to deactivate', isActive: true, permissions }, 'sa');
  return { id: r.d?.data?.id, r, missing: Object.keys(perms).filter((c) => !byCode.has(c)) };
}

async function createClient(slug, name, samplerEmail) {
  return req('POST', '/clients', {
    bankVendorType: 'Bank',
    bankVendorName: name,
    mobileNumber: '9876543210',
    email: mail(slug),
    natureOfServices: 'Physical verification',
    samplerEmail,
    address: 'E2E Road',
    pinCode: '380001',
    state: 'Gujarat',
    city: 'Ahmedabad',
    bankName: 'State Bank',
    accountHolderName: name,
    accountNumber: '1234567890',
    ifscCode: 'SBIN0001234',
  }, 'sa');
}

async function createInternalUser(fullName, email, customRoleId, reportingPersonIds, assignedClientIds) {
  return req('POST', '/users', {
    fullName,
    email,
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
    customRoleId,
    reportingPersonIds,
    assignedClientIds,
  }, 'sa');
}

async function seedFieldAgent(conn, fullName, email, reportsTo) {
  const userId = randomUUID();
  const hash = await bcrypt.hash(PASSWORD, 10);
  await conn.query(
    `INSERT INTO users (id, full_name, email, password, role, is_active, city, pincode, created_at)
     VALUES (?, ?, ?, ?, 'FIELD_AGENT', 1, 'Ahmedabad', '380001', NOW())`,
    [userId, fullName, email, hash],
  );
  const [[mx]] = await conn.query(`SELECT COALESCE(MAX(field_agent_seq), 0) AS mx FROM field_assistants`);
  const seq = Number(mx.mx || 0) + 1;
  const parts = fullName.split(' ');
  await conn.query(
    `INSERT INTO field_assistants
      (id, user_id, first_name, last_name, full_name, gender, date_of_birth, age,
       field_agent_seq, field_agent_id, status, personal_email_id, personal_mobile, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Male', '1995-01-01', 30, ?, ?, 'Active', ?, '9876500001', NOW(), NOW())`,
    [randomUUID(), userId, parts[0], parts[parts.length - 1], fullName, seq, `SWFAID-P${String(seq).padStart(4, '0')}`, email],
  );
  await conn.query(
    `INSERT INTO user_reporting_relationships (id, user_id, reporting_person_id, created_at) VALUES (?, ?, ?, NOW())`,
    [randomUUID(), userId, reportsTo],
  );
  return userId;
}

// ── Case helpers ───────────────────────────────────────────────────────────

let addrSeq = 0;
function addr(role, type, fields, coords) {
  addrSeq += 1;
  return {
    key: `${role}-PVE2E${RUN}${addrSeq}`,
    addressType: type,
    state: 'Gujarat',
    city: 'Ahmedabad',
    ...fields,
    ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
  };
}

function party(name, addresses) {
  return { customerName: name, primaryMobile: '', mobile: '', email: '', addresses };
}

async function createCase(who, tag, body) {
  const r = await req('POST', '/physical-verifications', {
    physicalVerificationType: PD_TYPE,
    verificationSubCategory: PD_SUB,
    verificationSelections: [{ verificationTypeId: PD_TYPE, verificationSubCategoryId: PD_SUB }],
    requestNumber: `${REQ_PREFIX}-${tag}`,
    product: 'Home Loan',
    priority: 'MEDIUM',
    hasCoApplicant: !!body.coApplicant,
    ...body,
  }, who);
  const id = r.d?.data?.id || null;
  if (id) ids.cases[tag] = id;
  return { r, id };
}

const getCase = (id, who = 'sa') => req('GET', `/physical-verifications/${id}`, undefined, who);
const visitsOf = async (id, who = 'sa') => rows((await req('GET', `/physical-verifications/${id}/visits`, undefined, who)).d);
const logsOf = async (id) => rows((await req('GET', `/physical-verifications/${id}/logs`, undefined, 'sa')).d);
const notificationsOf = async (who) => rows((await req('GET', '/notifications?limit=100', undefined, who)).d);
const mentions = (n, id) => JSON.stringify(n).includes(id);

async function agentSubmit(who, visitId) {
  const a = await req('POST', `/physical-verifications/visits/${visitId}/start-trip`, { latitude: AMD.lat, longitude: AMD.lng, isDriving: true }, who);
  if (!a.ok) return { ok: false, step: 'start-trip', msg: a.msg };
  const b = await req('POST', `/physical-verifications/visits/${visitId}/end-trip`, { latitude: AMD.lat, longitude: AMD.lng, isDriving: false }, who);
  if (!b.ok) return { ok: false, step: 'end-trip', msg: b.msg };
  const c = await req('POST', `/physical-verifications/visits/${visitId}/field-agent-submit`, { answers: {} }, who);
  if (!c.ok) return { ok: false, step: 'submit', msg: c.msg };
  return { ok: true, status: c.d?.data?.status };
}

// ── Main ───────────────────────────────────────────────────────────────────

(async () => {
  console.log(`PV workflow E2E run ${RUN} against ${BASE}\n`);
  const conn = await db();

  // ── Setup ────────────────────────────────────────────
  const sa = await login('sa', SA_EMAIL, SA_PASS);
  record('Setup', 'SETUP-SA', 'Super Admin login', sa.ok, sa.msg);
  if (!sa.ok) return finish(conn);

  const full = ['VIEW', 'LIST', 'ADD', 'EDIT'];
  const samplerRole = await createPvRole(`PV E2E Sampler ${RUN}`, {
    DASHBOARD: ['VIEW'],
    VERIFICATION: full,
    CLIENT_MANAGEMENT: ['VIEW', 'LIST'],
    FIELD_AGENT: ['VIEW', 'LIST'],
    INTERNAL_USER_MANAGEMENT: ['VIEW', 'LIST'],
    PV_ASSIGNMENT: full,
    PV_DOCUMENT_REVIEW: full,
    PV_CASE_REVIEW: full,
    PV_FINAL_REPORT: full,
  });
  record('Setup', 'SETUP-ROLE', 'Create sampler role with all PV permissions', !!samplerRole.id,
    samplerRole.id ? `missing modules: ${samplerRole.missing.join(',') || 'none'}` : samplerRole.r.msg);
  const viewerRole = await createPvRole(`PV E2E Viewer ${RUN}`, { VERIFICATION: ['VIEW', 'LIST'] });
  record('Setup', 'SETUP-ROLE-VIEW', 'Create view-only PV role', !!viewerRole.id, viewerRole.r.msg || '');
  if (!samplerRole.id || !viewerRole.id) return finish(conn);

  const clientDefs = [
    ['c1', `PVE Bank One ${RUN}`, mail('s1')],
    ['c2', `PVE Bank Two ${RUN}`, mail('s2')],
    ['c3', `PVE Bank Three ${RUN}`, mail('s2')],
  ];
  for (const [slug, name, sampler] of clientDefs) {
    const r = await createClient(slug, name, sampler);
    ids.clients[slug] = r.d?.data?.id;
    record('Setup', `SETUP-${slug.toUpperCase()}`, `Create client ${slug.toUpperCase()} (sampler ${sampler.split('.')[1]})`, !!ids.clients[slug], r.msg);
    if (ids.clients[slug]) {
      await conn.query(`UPDATE users SET password = ? WHERE email = ?`, [await bcrypt.hash(PASSWORD, 10), mail(slug)]);
    }
  }
  if (!ids.clients.c1 || !ids.clients.c2 || !ids.clients.c3) return finish(conn);

  const t1 = await createInternalUser('PVE Team Leader', mail('t1'), samplerRole.id, [], []);
  ids.users.t1 = t1.d?.data?.id;
  const s1 = await createInternalUser('PVE Sampler One', mail('s1'), samplerRole.id, [ids.users.t1], [ids.clients.c1]);
  ids.users.s1 = s1.d?.data?.id;
  const s2 = await createInternalUser('PVE Sampler Two', mail('s2'), samplerRole.id, [ids.users.t1], [ids.clients.c2, ids.clients.c3]);
  ids.users.s2 = s2.d?.data?.id;
  const v1 = await createInternalUser('PVE Viewer', mail('v1'), viewerRole.id, [ids.users.t1], [ids.clients.c1]);
  ids.users.v1 = v1.d?.data?.id;
  record('Setup', 'SETUP-STAFF', 'Create T1, S1 (→T1, C1), S2 (→T1, C2+C3), V1 (view-only)',
    !!(ids.users.t1 && ids.users.s1 && ids.users.s2 && ids.users.v1),
    [t1, s1, s2, v1].map((x) => x.ok ? 'ok' : x.msg).join(' | '));
  if (!ids.users.s1 || !ids.users.s2) return finish(conn);

  try {
    ids.users.f1 = await seedFieldAgent(conn, 'PVE Agent One', mail('f1'), ids.users.s1);
    ids.users.f2 = await seedFieldAgent(conn, 'PVE Agent Two', mail('f2'), ids.users.s2);
    record('Setup', 'SETUP-FA', 'Seed F1 (→S1) and F2 (→S2)', true);
  } catch (e) {
    record('Setup', 'SETUP-FA', 'Seed F1 (→S1) and F2 (→S2)', false, e.message);
    return finish(conn);
  }

  for (const who of ['t1', 's1', 's2', 'v1', 'f1', 'f2', 'c1', 'c2', 'c3']) {
    const l = await login(who, mail(who));
    record('Setup', `SETUP-LOGIN-${who.toUpperCase()}`, `${who.toUpperCase()} login`, l.ok, l.ok ? l.user?.role : l.msg);
  }

  // ── Scenario 1: Field agent attendance ───────────────
  {
    const S = '1. Attendance';
    for (const who of ['f1', 'f2']) {
      const r = await checkIn(who, { locationType: 'RESIDENCE', locationLabel: 'E2E home', latitude: AMD.lat, longitude: AMD.lng });
      record(S, `ATT-CHECKIN-${who.toUpperCase()}`, `${who.toUpperCase()} checks in with GPS + selfie`, r.ok, r.msg);
    }
    const [[row]] = await conn.query(
      `SELECT latitude, longitude, attendance_date FROM field_agent_attendance WHERE field_agent_user_id = ? ORDER BY created_at DESC LIMIT 1`,
      [ids.users.f1],
    );
    record(S, 'ATT-COORDS', 'Check-in latitude/longitude stored', row && Number(row.latitude) === AMD.lat && Number(row.longitude) === AMD.lng,
      row ? `${row.latitude},${row.longitude} date=${row.attendance_date}` : 'no row');
    const dup = await checkIn('f1', { locationType: 'RESIDENCE', latitude: AMD.lat, longitude: AMD.lng });
    record(S, 'ATT-DUP', 'Second check-in the same day is rejected', !dup.ok && dup.s !== 500, `${dup.s} ${dup.msg}`);
    const ping = await req('POST', '/field-agent-attendance/me/location-ping', { latitude: NEAR_200M.lat, longitude: NEAR_200M.lng }, 'f1');
    const [[pinged]] = await conn.query(
      `SELECT last_latitude, last_longitude FROM field_agent_attendance WHERE field_agent_user_id = ? ORDER BY created_at DESC LIMIT 1`,
      [ids.users.f1],
    );
    record(S, 'ATT-PING', 'Location ping stores the latest position', ping.ok && Number(pinged?.last_latitude) === NEAR_200M.lat,
      `${ping.s} ${ping.msg} last=${pinged?.last_latitude},${pinged?.last_longitude}`);
    const badPing = await req('POST', '/field-agent-attendance/me/location-ping', { latitude: 123, longitude: 72 }, 'f1');
    record(S, 'ATT-PING-VALIDATE', 'Invalid latitude rejected', badPing.s === 400, `${badPing.s}`);
  }

  // ── Scenario 2: Draft isolation ──────────────────────
  let c1Single = null;
  {
    const S = '2. Draft isolation';
    const { r, id } = await createCase('c1', 'C1-SINGLE', {
      verificationMode: 'FIELD',
      applicant: party('PVE Single Applicant', [addr('APP', 'RESIDENTIAL', { flatPlotNo: 'A-1', buildingName: 'Shanti Residency', pincode: '380001' }, AMD)]),
    });
    c1Single = id;
    record(S, 'DRAFT-CREATE', 'Client C1 creates a draft', r.ok && r.d?.data?.status === 'DRAFT', r.msg || r.d?.data?.status);
    if (id) {
      const s1See = await getCase(id, 's1');
      record(S, 'DRAFT-HIDDEN-S1', "Sampler S1 cannot open C1's unsubmitted draft", s1See.s === 404 || s1See.s === 403, `${s1See.s}`);
      const list = await req('GET', `/physical-verifications?page=1&limit=50&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 's1');
      record(S, 'DRAFT-HIDDEN-LIST', "Draft not in S1's list", !rows(list.d).some((x) => x.id === id), `rows=${rows(list.d).length}`);
      const own = await getCase(id, 'c1');
      record(S, 'DRAFT-OWNER', 'Client C1 can open its own draft', own.ok, `${own.s}`);
      const edit = await req('PATCH', `/physical-verifications/${id}`, { applicant: party('PVE Single Applicant Edited', [addr('APP', 'RESIDENTIAL', { flatPlotNo: 'A-1', buildingName: 'Shanti Residency', pincode: '380001' }, AMD)]) }, 'c1');
      record(S, 'DRAFT-EDIT', 'Client can edit while in draft', edit.ok, edit.msg);
    }
  }

  // ── Scenario 3: Submit, sampler notification, single-address auto-assign in hierarchy ──
  {
    const S = '3. Submit + auto-assign';
    if (c1Single) {
      const [a, b] = await Promise.all([
        req('POST', `/physical-verifications/${c1Single}/submit`, {}, 'c1'),
        req('POST', `/physical-verifications/${c1Single}/submit`, {}, 'c1'),
      ]);
      record(S, 'SUBMIT-PARALLEL', 'Two simultaneous submits both answer without error', a.ok && b.ok, `${a.s} "${a.msg}" | ${b.s} "${b.msg}"`);
      const visits = await visitsOf(c1Single);
      record(S, 'SUBMIT-ONE-VISIT', 'Single address → exactly one visit (no duplicates from the race)', visits.length === 1, `visits=${visits.length}`);
      const assignedTo = visits[0]?.assignedFieldAgentUserId;
      record(S, 'AUTO-ASSIGN-HIERARCHY', "Auto-assigned to F1 (S1's agent), never F2", assignedTo === ids.users.f1,
        `assigned=${assignedTo === ids.users.f1 ? 'F1' : assignedTo === ids.users.f2 ? 'F2' : assignedTo || 'none'}`);
      const g = await getCase(c1Single, 'sa');
      record(S, 'SUBMIT-STATUS', 'Parent status follows assignment (ASSIGNED / AGENT_ASSIGNED when auto-assigned)',
        assignedTo ? ['ASSIGNED', 'AGENT_ASSIGNED'].includes(g.d?.data?.status) : g.d?.data?.status === 'IN_PROGRESS',
        `status=${g.d?.data?.status} submittedAt=${g.d?.data?.submittedAt}`);
      await sleep(800);
      const s1n = (await notificationsOf('s1')).filter((n) => mentions(n, c1Single));
      const submittedN = s1n.filter((n) => /submitted|new verification request/i.test(`${n.title} ${n.messageText}`));
      record(S, 'NOTIFY-SAMPLER', 'Sampler S1 gets exactly one in-app "submitted" notification', submittedN.length === 1, `matching=${submittedN.length} total=${s1n.length}`);
      const s2n = (await notificationsOf('s2')).filter((n) => mentions(n, c1Single));
      record(S, 'NOTIFY-NOT-S2', 'Sampler S2 (other clients) is not notified', s2n.length === 0, `s2=${s2n.length}`);
      if (assignedTo === ids.users.f1) {
        const f1n = (await notificationsOf('f1')).filter((n) => mentions(n, visits[0].id));
        record(S, 'NOTIFY-AGENT', 'F1 gets an assignment notification', f1n.length >= 1, `f1=${f1n.length}`);
      }
      const again = await req('POST', `/physical-verifications/${c1Single}/submit`, {}, 'c1');
      const after = await visitsOf(c1Single);
      record(S, 'RESUBMIT-SAFE', 'Re-submitting does not wipe the agent assignment',
        after.length === 1 && after[0].assignedFieldAgentUserId === assignedTo, `${again.s} "${again.msg}"`);
      const clientEdit = await req('PATCH', `/physical-verifications/${c1Single}`, { applicant: party('PVE Hacked Name', []) }, 'c1');
      const g2 = await getCase(c1Single, 'sa');
      record(S, 'LOCK-AFTER-SUBMIT', 'Client edit after submit does not change applicant details',
        g2.d?.data?.applicant?.customerName === 'PVE Single Applicant Edited', `${clientEdit.s} name=${g2.d?.data?.applicant?.customerName}`);
    }
  }

  // ── Scenario 4: Client isolation ─────────────────────
  let c2Case = null;
  {
    const S = '4. Client isolation';
    const { id } = await createCase('c2', 'C2-CASE', {
      verificationMode: 'FIELD',
      applicant: party('PVE C2 Applicant', [addr('APP', 'RESIDENTIAL', { flatPlotNo: 'B-2', buildingName: 'Lake View', pincode: '380008' }, AMD)]),
    });
    c2Case = id;
    if (id) await req('POST', `/physical-verifications/${id}/submit`, {}, 'c2');
    if (c1Single && c2Case) {
      const x = await getCase(c2Case, 'c1');
      record(S, 'ISO-C1-GET-C2', "C1 cannot open C2's case", x.s === 403 || x.s === 404, `${x.s}`);
      const y = await getCase(c1Single, 'c3');
      record(S, 'ISO-C3-GET-C1', "C3 cannot open C1's case", y.s === 403 || y.s === 404, `${y.s}`);
      const list = await req('GET', `/physical-verifications?page=1&limit=100&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 'c1');
      const leaked = rows(list.d).filter((r) => r.clientId && r.clientId !== ids.clients.c1);
      record(S, 'ISO-C1-LIST', "C1's list contains only C1 cases", list.ok && leaked.length === 0, `rows=${rows(list.d).length} leaked=${leaked.length}`);
      const forged = await req('GET', `/physical-verifications?page=1&limit=100&clientId=${ids.clients.c2}`, undefined, 'c1');
      record(S, 'ISO-C1-FORGED-FILTER', 'C1 passing clientId=C2 still sees no C2 cases',
        !rows(forged.d).some((r) => r.clientId === ids.clients.c2), `rows=${rows(forged.d).length}`);
    }
  }

  // ── Scenario 5: Hierarchy scoping ────────────────────
  {
    const S = '5. Hierarchy scoping';
    if (c1Single && c2Case) {
      const s1c2 = await getCase(c2Case, 's1');
      record(S, 'HIER-S1-NO-C2', "S1 cannot open C2's case", s1c2.s === 403 || s1c2.s === 404, `${s1c2.s}`);
      const s2c1 = await getCase(c1Single, 's2');
      record(S, 'HIER-S2-NO-C1', "S2 cannot open C1's case", s2c1.s === 403 || s2c1.s === 404, `${s2c1.s}`);
      const s2c2 = await getCase(c2Case, 's2');
      record(S, 'HIER-S2-C2', "S2 can open C2's case", s2c2.ok, `${s2c2.s}`);
      const t1a = await getCase(c1Single, 't1');
      const t1b = await getCase(c2Case, 't1');
      record(S, 'HIER-T1-BOTH', 'T1 can open both C1 and C2 cases', t1a.ok && t1b.ok, `${t1a.s}/${t1b.s}`);
      const s1List = await req('GET', `/physical-verifications?page=1&limit=100&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 's1');
      record(S, 'HIER-S1-LIST', "S1's list has C1 cases only", rows(s1List.d).every((r) => r.clientId === ids.clients.c1) && rows(s1List.d).length >= 1,
        `rows=${rows(s1List.d).length}`);
      const s1AssignF2 = await req('POST', `/physical-verifications/visits/${(await visitsOf(c1Single))[0]?.id}/assign-agent`, { fieldAgentUserId: ids.users.f2 }, 's1');
      record(S, 'HIER-S1-ASSIGN-F2', "S1 cannot assign S2's agent F2", !s1AssignF2.ok, `${s1AssignF2.s} ${s1AssignF2.msg}`);
      const f2Visit = await req('GET', `/physical-verifications/visits/${(await visitsOf(c1Single))[0]?.id}`, undefined, 'f2');
      record(S, 'HIER-F2-NO-VISIT', "F2 cannot open F1's visit", f2Visit.s === 403 || f2Visit.s === 404, `${f2Visit.s}`);
    }
  }

  // ── Scenario 6: Permissions ──────────────────────────
  {
    const S = '6. Permissions';
    if (c1Single) {
      const v = await visitsOf(c1Single);
      const viewSee = await getCase(c1Single, 'v1');
      record(S, 'PERM-V1-VIEW', 'View-only user can open a case in scope', viewSee.ok, `${viewSee.s}`);
      const viewAssign = await req('POST', `/physical-verifications/visits/${v[0]?.id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 'v1');
      record(S, 'PERM-V1-ASSIGN', 'View-only user cannot assign (no PV_ASSIGNMENT)', viewAssign.s === 403, `${viewAssign.s} ${viewAssign.msg}`);
      const viewFinal = await req('PATCH', `/physical-verifications/${c1Single}/final-status`, { finalStatus: 'POSITIVE' }, 'v1');
      record(S, 'PERM-V1-FINAL', 'View-only user cannot set final status (no PV_FINAL_REPORT)', viewFinal.s === 403, `${viewFinal.s}`);
      const clientTeam = await req('GET', '/physical-verifications/team-overview', undefined, 'c1');
      record(S, 'PERM-CLIENT-TEAM', 'Client cannot read team overview', clientTeam.s === 403, `${clientTeam.s}`);
      const clientAssign = await req('POST', `/physical-verifications/visits/${v[0]?.id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 'c1');
      record(S, 'PERM-CLIENT-ASSIGN', 'Client cannot assign agents', clientAssign.s === 403, `${clientAssign.s}`);
      const agentApprove = await req('POST', `/physical-verifications/visits/${v[0]?.id}/approve`, { note: 'x' }, 'f1');
      record(S, 'PERM-AGENT-APPROVE', 'Field agent cannot approve visits', agentApprove.s === 403, `${agentApprove.s}`);
    }
  }

  // ── Scenario 7: Address limit + 500 m grouping ───────
  let multi = null;
  {
    const S = '7. Addresses + grouping';
    const eleven = Array.from({ length: 11 }, (_, i) => addr('APP', 'RESIDENTIAL', { flatPlotNo: `${i + 1}`, pincode: '380001' }, AMD));
    const tooMany = await createCase('c1', 'C1-ELEVEN', { verificationMode: 'FIELD', applicant: party('PVE Eleven', eleven) });
    record(S, 'ADDR-MAX-10', '11 addresses for one person rejected', tooMany.r.s === 400, `${tooMany.r.s} ${tooMany.r.msg}`);
    const ten = Array.from({ length: 10 }, (_, i) => addr('APP', 'RESIDENTIAL', { flatPlotNo: `${i + 1}`, pincode: '380001' }, AMD));
    const okTen = await createCase('c1', 'C1-TEN', { verificationMode: 'FIELD', applicant: party('PVE Ten', ten) });
    record(S, 'ADDR-10-OK', '10 addresses accepted', okTen.r.ok, okTen.r.msg);

    const near1 = addr('APP', 'RESIDENTIAL', { flatPlotNo: '12', buildingName: 'Sunrise Apartments', pincode: '380001' }, AMD);
    const near2 = addr('CO', 'RESIDENTIAL', { flatPlotNo: '4', buildingName: 'Green Park Society', pincode: '380001' }, NEAR_200M);
    const far = addr('APP', 'RESIDENTIAL', { flatPlotNo: '7', buildingName: 'Old Family Home', pincode: '380013' }, FAR_6KM);
    const office = addr('APP', 'OFFICE', { businessName: 'PVE Traders', flatPlotNo: 'Shop 3', buildingName: 'Market Yard', pincode: '380001' }, AMD);
    const { r, id } = await createCase('c1', 'C1-MULTI', {
      verificationMode: 'FIELD_AND_DOCUMENT',
      applicant: party('PVE Ramesh', [near1, far, office]),
      coApplicant: party('PVE Sita', [near2]),
      documentTypeVerifications: [
        { documentType: 'Electricity Bill', documentPrimaryKey: 'EB-1', remark: 'Home proof', addressKey: near1.key },
        { documentType: 'PAN Card', documentPrimaryKey: 'PAN-1', remark: 'Identity', addressKey: null },
      ],
    });
    multi = id;
    record(S, 'GROUP-CREATE', 'Multi-address FIELD_AND_DOCUMENT case created by C1', r.ok, r.msg);
    if (id) {
      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'c1');
      const visits = s.d?.data?.visits || (await visitsOf(id));
      record(S, 'GROUP-VISITS', '4 addresses (2 within 500 m) → 3 visits', visits.length === 3, `visits=${visits.length} ${s.msg || ''}`);
      const grouped = visits.find((v) => v.addressSnapshot?.groupedBy === 'PROXIMITY');
      record(S, 'GROUP-PROXIMITY', 'Applicant + co-applicant homes ~200 m apart share one visit',
        !!grouped && grouped.addressSnapshot.addressKeys.includes(near1.key) && grouped.addressSnapshot.addressKeys.includes(near2.key),
        grouped ? `distance=${grouped.addressSnapshot.groupedDistanceMeters} m parties=${(grouped.addressSnapshot.parties || []).map((p) => p.label).join(', ')}` : 'no grouped visit');
      const farVisit = visits.find((v) => (v.addressSnapshot?.addressKeys || []).includes(far.key));
      record(S, 'GROUP-FAR-SEPARATE', 'Address ~6 km away stays a separate visit', !!farVisit && farVisit.addressSnapshot.addressKeys.length === 1, '');
      const officeVisit = visits.find((v) => (v.addressSnapshot?.addressKeys || []).includes(office.key));
      record(S, 'GROUP-TYPE-SEPARATE', 'Office at the same spot as a home stays its own visit', !!officeVisit && officeVisit.addressSnapshot.addressKeys.length === 1, '');
      record(S, 'GROUP-COORDS', 'Visits carry pinned coordinates for routing', visits.every((v) => v.addressSnapshot?.latitude != null), '');
      record(S, 'MULTI-NO-AUTO', 'Multiple addresses → nothing auto-assigned', visits.every((v) => !v.assignedFieldAgentUserId), '');
      const g = await getCase(id, 'sa');
      record(S, 'STATUS-SAMPLER-REVIEW', 'Nothing assigned → status IN_PROGRESS (Sampler Review)', g.d?.data?.status === 'IN_PROGRESS', g.d?.data?.status);
    }
  }

  // ── Scenario 8: Manual assignment, Partial Assign, concurrency ──
  {
    const S = '8. Assignment';
    if (multi) {
      const visits = await visitsOf(multi);
      const first = await req('POST', `/physical-verifications/visits/${visits[0].id}/assign-agent`, { fieldAgentUserId: ids.users.f1, note: 'E2E' }, 's1');
      record(S, 'ASSIGN-S1-F1', 'S1 assigns F1 to the first visit', first.ok, first.msg);
      const g1 = await getCase(multi, 'sa');
      record(S, 'STATUS-PARTIAL', 'One of three visits assigned → PARTIAL_ASSIGNED', g1.d?.data?.status === 'PARTIAL_ASSIGNED', g1.d?.data?.status);
      const partialList = await req('GET', `/physical-verifications?page=1&limit=50&bucket=PARTIAL_ASSIGN&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 's1');
      record(S, 'BUCKET-PARTIAL', 'Case appears in the Partial Assign bucket list', rows(partialList.d).some((r) => r.id === multi), `rows=${rows(partialList.d).length}`);

      const same = await req('POST', `/physical-verifications/visits/${visits[0].id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 's1');
      const v0 = (await visitsOf(multi)).find((v) => v.id === visits[0].id);
      record(S, 'ASSIGN-SAME-NOOP', 'Assigning the same agent again keeps the assignment', same.ok && v0.assignedFieldAgentUserId === ids.users.f1 && v0.status === 'AGENT_ASSIGNED', `${same.s} ${same.msg} status=${v0.status}`);

      // Race: T1 assigns F1 and F2 to the same visit at the same time.
      const [ra, rb] = await Promise.all([
        req('POST', `/physical-verifications/visits/${visits[1].id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 't1'),
        req('POST', `/physical-verifications/visits/${visits[1].id}/assign-agent`, { fieldAgentUserId: ids.users.f2 }, 't1'),
      ]);
      const v1 = (await visitsOf(multi)).find((v) => v.id === visits[1].id);
      const winners = [ra.ok ? ids.users.f1 : null, rb.ok ? ids.users.f2 : null].filter(Boolean);
      record(S, 'ASSIGN-RACE', 'Simultaneous assignment ends with exactly one agent, matching a successful call',
        winners.length >= 1 && winners.includes(v1.assignedFieldAgentUserId),
        `f1=${ra.s} f2=${rb.s} final=${v1.assignedFieldAgentUserId === ids.users.f1 ? 'F1' : v1.assignedFieldAgentUserId === ids.users.f2 ? 'F2' : v1.assignedFieldAgentUserId}`);
      // Keep the rest of the flow on F1.
      if (v1.assignedFieldAgentUserId !== ids.users.f1) {
        await req('POST', `/physical-verifications/visits/${visits[1].id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 's1');
      }
      const third = await req('POST', `/physical-verifications/visits/${visits[2].id}/assign-agent`, { fieldAgentUserId: ids.users.f1 }, 's1');
      const g2 = await getCase(multi, 'sa');
      record(S, 'STATUS-ON-FIELD', 'All visits assigned → ASSIGNED (On Field)', third.ok && g2.d?.data?.status === 'ASSIGNED', `${g2.d?.data?.status}`);
    }
  }

  // ── Scenario 9: Agent case list + routed ETA ─────────
  {
    const S = '9. Agent list + ETA';
    const list = await req('GET', `/physical-verifications/visits/assigned?page=1&limit=100&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 'f1');
    const mine = rows(list.d);
    record(S, 'AGENT-LIST', 'F1 sees its assigned visits (single + multi cases)', list.ok && mine.length >= 4, `rows=${mine.length}`);
    record(S, 'AGENT-LIST-ONLY-MINE', 'F1 list contains only visits assigned to F1', mine.every((v) => v.assignedFieldAgentUserId === ids.users.f1), '');
    const f2List = await req('GET', `/physical-verifications/visits/assigned?page=1&limit=100&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 'f2');
    record(S, 'AGENT-F2-EMPTY', "F2 sees none of F1's visits", rows(f2List.d).every((v) => v.assignedFieldAgentUserId === ids.users.f2), `rows=${rows(f2List.d).length}`);
    const route = await req('GET', `/geo/route?fromLat=${AMD.lat}&fromLng=${AMD.lng}&toLat=${FAR_6KM.lat}&toLng=${FAR_6KM.lng}`, undefined, 'f1');
    const rd = route.d?.data || {};
    record(S, 'ETA-ROUTE', 'Route API returns distance, and an ETA when road routing is available',
      route.ok && rd.distanceKm > 0 && (rd.source === 'STRAIGHT_LINE' ? rd.durationMinutes == null : rd.durationMinutes > 0),
      `source=${rd.source} km=${rd.distanceKm} min=${rd.durationMinutes}`);
    const badRoute = await req('GET', `/geo/route?fromLat=999&fromLng=0&toLat=0&toLng=0`, undefined, 'f1');
    record(S, 'ETA-VALIDATE', 'Route API rejects invalid coordinates', badRoute.s === 400, `${badRoute.s}`);
  }

  // ── Scenario 10: Field submission + visit review (reject → revisit → approve) ──
  {
    const S = '10. Visit review';
    if (multi) {
      const visits = await visitsOf(multi);
      let ok = 0;
      const errs = [];
      for (const v of visits) {
        const res = await agentSubmit('f1', v.id);
        if (res.ok) ok += 1; else errs.push(`${res.step}: ${res.msg}`);
      }
      record(S, 'AGENT-SUBMIT', 'F1 starts trip, ends trip and submits every visit', ok === visits.length, errs.join(' | ') || `${ok}/${visits.length}`);
      const g = await getCase(multi, 'sa');
      record(S, 'STATUS-SUBMITTED', 'Parent rolls up to AGENT_SUBMITTED (or APPROVED when scoring auto-approves)', ['AGENT_SUBMITTED', 'APPROVED'].includes(g.d?.data?.status), g.d?.data?.status);
      const caseReview = await req('GET', `/physical-verifications?page=1&limit=50&bucket=PENDING_CASE_REVIEW&search=${encodeURIComponent(REQ_PREFIX)}`, undefined, 's1');
      record(S, 'BUCKET-CASE-REVIEW', 'Case is in the Pending Case Review bucket', g.d?.data?.status !== 'AGENT_SUBMITTED' || rows(caseReview.d).some((r) => r.id === multi), `rows=${rows(caseReview.d).length}`);

      const target = (await visitsOf(multi)).find((v) => v.status === 'AGENT_SUBMITTED');
      if (target) {
        const rej = await req('POST', `/physical-verifications/visits/${target.id}/reject`, { reason: 'Photo of door missing', note: 'Please revisit' }, 's1');
        record(S, 'VISIT-REJECT', 'S1 rejects one visit with a reason', rej.ok, rej.msg);
        const gr = await getCase(multi, 'sa');
        record(S, 'STATUS-REVISIT', 'A rejected visit → parent REJECTED (Revisit)', gr.d?.data?.status === 'REJECTED', gr.d?.data?.status);
        await sleep(500);
        const f1n = (await notificationsOf('f1')).filter((n) => mentions(n, target.id) && /reject|revisit/i.test(`${n.title} ${n.messageText}`));
        record(S, 'VISIT-REJECT-NOTIFY', 'F1 is notified about the rejection', f1n.length >= 1, `n=${f1n.length}`);
        const logs = await logsOf(multi);
        record(S, 'VISIT-HISTORY', 'Rejection is written to the case history with the visit id', logs.some((l) => l.action === 'REJECTED' && JSON.stringify(l).includes(target.id)), `logs=${logs.length}`);
        const locked = await req('POST', `/physical-verifications/visits/${target.id}/field-agent-submit`, { answers: {} }, 'f1');
        record(S, 'VISIT-REJECTED-LOCKED', 'Rejected visit stays locked for the agent until re-assigned', !locked.ok, `${locked.s} ${locked.msg}`);
        const reassign = await req('POST', `/physical-verifications/visits/${target.id}/assign-agent`, { fieldAgentUserId: ids.users.f1, note: 'Revisit' }, 's1');
        const reopened = (await visitsOf(multi)).find((v) => v.id === target.id);
        record(S, 'VISIT-REVISIT-ASSIGN', 'S1 re-assigns the rejected visit to F1 for a revisit', reassign.ok && reopened?.status === 'AGENT_ASSIGNED', `${reassign.msg} status=${reopened?.status}`);
        const resub = await agentSubmit('f1', target.id);
        record(S, 'VISIT-RESUBMIT', 'F1 revisits and re-submits the rejected visit', resub.ok, resub.ok ? resub.status : `${resub.step}: ${resub.msg}`);
      } else {
        record(S, 'VISIT-REJECT', 'S1 rejects one visit with a reason', false, 'no AGENT_SUBMITTED visit (all auto-approved?)');
      }
      let approved = 0;
      for (const v of await visitsOf(multi)) {
        if (v.status === 'APPROVED') { approved += 1; continue; }
        const a = await req('POST', `/physical-verifications/visits/${v.id}/approve`, { note: 'E2E approved' }, 's1');
        if (a.ok) approved += 1; else console.log('   approve failed', a.s, a.msg);
      }
      const ga = await getCase(multi, 'sa');
      record(S, 'VISIT-APPROVE-ALL', 'S1 approves every visit → parent APPROVED (Ready for Report)', approved === 3 && ga.d?.data?.status === 'APPROVED', `${approved}/3 status=${ga.d?.data?.status}`);
    }
  }

  // ── Scenario 11: Document review with mandatory remark ──
  {
    const S = '11. Document review';
    if (multi) {
      const noRemark = await req('PATCH', `/physical-verifications/${multi}/documents/0/review`, { status: 'APPROVED' }, 's1');
      record(S, 'DOC-APPROVE-NO-REMARK', 'Approving a document without a remark is rejected', noRemark.s === 400, `${noRemark.s} ${noRemark.msg}`);
      const rejNoRemark = await req('PATCH', `/physical-verifications/${multi}/documents/1/review`, { status: 'REJECTED', note: '   ' }, 's1');
      record(S, 'DOC-REJECT-BLANK', 'Rejecting with a blank remark is rejected', rejNoRemark.s === 400, `${rejNoRemark.s} ${rejNoRemark.msg}`);
      const s2Try = await req('PATCH', `/physical-verifications/${multi}/documents/0/review`, { status: 'APPROVED', note: 'x' }, 's2');
      record(S, 'DOC-S2-BLOCKED', "S2 cannot review C1's documents", !s2Try.ok, `${s2Try.s}`);
      const earlyComplete = await req('POST', `/physical-verifications/${multi}/complete`, { finalStatus: 'POSITIVE' }, 's1');
      record(S, 'DOC-BLOCKS-REPORT', 'Report cannot be generated while documents are unreviewed', !earlyComplete.ok, `${earlyComplete.s} ${earlyComplete.msg}`);
      const a = await req('PATCH', `/physical-verifications/${multi}/documents/0/review`, { status: 'APPROVED', note: 'Bill matches address' }, 's1');
      const b = await req('PATCH', `/physical-verifications/${multi}/documents/1/review`, { status: 'APPROVED', note: 'PAN verified' }, 's1');
      record(S, 'DOC-APPROVE', 'Both documents approved with remarks', a.ok && b.ok, `${a.msg} | ${b.msg}`);
      const g = await getCase(multi, 'c1');
      const docs = g.d?.data?.documentTypeVerifications || [];
      record(S, 'DOC-CLIENT-SEES', 'Client sees review status and remark', docs.every((d) => d.reviewStatus === 'APPROVED' && d.reviewNote), JSON.stringify(docs.map((d) => [d.reviewStatus, d.reviewNote])));
    }
  }

  // ── Scenario 12: Final status, report, dashboard buckets ──
  {
    const S = '12. Final status + report';
    if (multi) {
      const noStatus = await req('POST', `/physical-verifications/${multi}/complete`, {}, 's1');
      record(S, 'FINAL-REQUIRED', 'Report generation without a final status is rejected', noStatus.s === 400, `${noStatus.s} ${noStatus.msg}`);
      const bad = await req('PATCH', `/physical-verifications/${multi}/final-status`, { finalStatus: 'MAYBE' }, 's1');
      record(S, 'FINAL-VALIDATE', 'Unknown final status rejected', bad.s === 400, `${bad.s}`);
      const setPos = await req('PATCH', `/physical-verifications/${multi}/final-status`, { finalStatus: 'POSITIVE', remark: 'First pass' }, 's1');
      const setRefer = await req('PATCH', `/physical-verifications/${multi}/final-status`, { finalStatus: 'REFER', remark: 'Office address needs credit review' }, 's1');
      record(S, 'FINAL-SET', 'Final status saved and changed (POSITIVE → REFER)', setPos.ok && setRefer.ok, `${setPos.msg} | ${setRefer.msg}`);
      const logs = await logsOf(multi);
      const fsLogs = logs.filter((l) => l.action === 'FINAL_STATUS_SET');
      record(S, 'FINAL-HISTORY', 'Each final status change is in the history', fsLogs.length >= 2, `entries=${fsLogs.length}`);
      const done = await req('POST', `/physical-verifications/${multi}/complete`, {}, 's1');
      record(S, 'REPORT-GENERATE', 'S1 generates the report using the saved final status', done.ok, `${done.s} ${done.msg}`);
      const g = await getCase(multi, 'c1');
      const fr = g.d?.data?.reportPayload?.finalReport || {};
      record(S, 'REPORT-STATUS', 'Case is REPORT_GENERATED', g.d?.data?.status === 'REPORT_GENERATED', g.d?.data?.status);
      record(S, 'REPORT-FINAL', 'Client report shows final status REFER with remark and who set it',
        fr.finalStatus === 'REFER' && !!fr.finalStatusRemark && !!fr.finalStatusBy, JSON.stringify({ s: fr.finalStatus, by: fr.finalStatusBy }));
      const locked = await req('PATCH', `/physical-verifications/${multi}/final-status`, { finalStatus: 'NEGATIVE' }, 's1');
      record(S, 'FINAL-LOCKED', 'Final status cannot change after the report', !locked.ok, `${locked.s} ${locked.msg}`);

      const st = await req('GET', '/physical-verifications/stats', undefined, 's1');
      const b = st.d?.data?.buckets || {};
      record(S, 'DASH-BUCKETS', 'S1 stats return bucket counts', st.ok && typeof b.COMPLETED === 'number' && b.COMPLETED >= 1, JSON.stringify(b));
      const cst = await req('GET', '/physical-verifications/stats', undefined, 'c2');
      record(S, 'DASH-CLIENT-SCOPED', "C2's stats do not count C1's completed case", (cst.d?.data?.buckets?.COMPLETED ?? 0) === 0, JSON.stringify(cst.d?.data?.buckets || {}));
      const team = await req('GET', '/physical-verifications/team-overview', undefined, 't1');
      const td = team.d?.data || {};
      const samplerIds = (td.samplers || []).map((s) => s.userId);
      const agentIds = (td.agents || []).map((a) => a.userId);
      record(S, 'TEAM-T1', 'T1 team overview lists S1, S2, F1 and F2',
        team.ok && samplerIds.includes(ids.users.s1) && samplerIds.includes(ids.users.s2) && agentIds.includes(ids.users.f1) && agentIds.includes(ids.users.f2),
        `samplers=${samplerIds.length} agents=${agentIds.length}`);
      const team1 = await req('GET', '/physical-verifications/team-overview', undefined, 's1');
      const a1 = (team1.d?.data?.agents || []).map((a) => a.userId);
      record(S, 'TEAM-S1', "S1's team overview shows F1 but not F2", a1.includes(ids.users.f1) && !a1.includes(ids.users.f2), `agents=${a1.length}`);
    }
  }

  return finish(conn);
})().catch(async (e) => {
  console.error(e);
  record('Fatal', 'FATAL', 'Unhandled error', false, e.message);
  finish();
});

async function finish(conn) {
  try { await conn?.end(); } catch { /* ignore */ }
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.length - pass;
  console.log(`\n${pass} passed, ${fail} failed (run ${RUN})`);
  const outDir = path.join(__dirname, '..', 'docs');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `QA_PV_WORKFLOW_E2E_${RUN}.json`);
  fs.writeFileSync(out, JSON.stringify({ run: RUN, base: BASE, requestPrefix: REQ_PREFIX, pass, fail, ids, results }, null, 2));
  console.log('Saved', out);
  process.exit(fail ? 1 : 0);
}
