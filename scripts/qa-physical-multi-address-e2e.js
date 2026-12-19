/**
 * Physical verification — multi-address E2E (API level, all roles).
 *
 * Usage: node scripts/qa-physical-multi-address-e2e.js
 * Env overrides: QA_BASE_URL, QA_PASSWORD, QA_SA, QA_CLIENT, QA_INTERNAL, QA_AGENT, QA_CALL_MOBILE
 *
 * Creates cases with request number "QA-TEST-<run>-*" so they can be found and deleted later.
 * Applicant mobile is left blank (auto calls are skipped) except the single call-check case,
 * which uses QA_CALL_MOBILE or the field agent's own registered mobile.
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const PASS = process.env.QA_PASSWORD || 'Test@123';
const LOGINS = {
  sa: process.env.QA_SA || 'superadmin@gmail.com',
  client: process.env.QA_CLIENT || 'client@yopmail.com',
  internal: process.env.QA_INTERNAL || 'darshan@gmail.com',
  agent: process.env.QA_AGENT || 'agent@yopmail.com',
};
const RUN = Date.now().toString(36).toUpperCase();
const PD_TYPE = 'dc520922-10c8-4827-b06b-ea5053d9978a';
const PD_SUB = '92268d8d-d989-434a-9cae-cf0cd13698c1';
const OTHER_CLIENT = 'cd5b4613-e62f-4379-b8d2-9803429c12a2';

const results = [];
const created = [];
const tok = {};
const me = {};

function record(id, title, ok, detail = '') {
  results.push({ id, title, status: ok ? 'PASS' : 'FAIL', detail: String(detail).slice(0, 400) });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${title}${detail ? ' — ' + String(detail).slice(0, 200) : ''}`);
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

const rows = (d) => d?.data?.items || d?.data?.data || d?.data?.rows || (Array.isArray(d?.data) ? d.data : []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
function addr(role, type, f) {
  seq += 1;
  return { key: `${role}-QA${RUN}${seq}`, addressType: type, state: 'Gujarat', ...f };
}

function party(name, addresses, mobile = '') {
  return { customerName: name, primaryMobile: mobile, mobile, email: '', addresses };
}

function baseCase(tag, extra) {
  return {
    physicalVerificationType: PD_TYPE,
    verificationSubCategory: PD_SUB,
    verificationSelections: [{ verificationTypeId: PD_TYPE, verificationSubCategoryId: PD_SUB }],
    requestNumber: `QA-TEST-${RUN}-${tag}`,
    product: 'Home Loan',
    priority: 'MEDIUM',
    ...extra,
  };
}

async function createCase(tag, body, who = 'sa') {
  const r = await req('POST', '/physical-verifications', baseCase(tag, body), who);
  const id = r.d?.data?.id;
  if (id) created.push({ tag, id });
  return { r, id };
}

async function visitsOf(id, who = 'sa') {
  const r = await req('GET', `/physical-verifications/${id}/visits`, undefined, who);
  return rows(r.d);
}

async function logsOf(id) {
  const r = await req('GET', `/physical-verifications/${id}/logs`, undefined, 'sa');
  return rows(r.d);
}

const loc = { latitude: 23.0225, longitude: 72.5714 };

async function agentCompleteVisit(visitId) {
  const a = await req('POST', `/physical-verifications/visits/${visitId}/start-trip`, { ...loc, isDriving: true }, 'agent');
  if (!a.ok) return { ok: false, step: 'start-trip', msg: a.msg };
  const b = await req('POST', `/physical-verifications/visits/${visitId}/end-trip`, { latitude: 23.03, longitude: 72.58, isDriving: false }, 'agent');
  if (!b.ok) return { ok: false, step: 'end-trip', msg: b.msg };
  const c = await req('POST', `/physical-verifications/visits/${visitId}/field-agent-submit`, { answers: {} }, 'agent');
  if (!c.ok) return { ok: false, step: 'submit', msg: c.msg };
  return { ok: true, status: c.d?.data?.status };
}

(async () => {
  console.log(`Run ${RUN} against ${BASE}\n`);

  // ── Auth ─────────────────────────────────────────────
  for (const [k, email] of Object.entries(LOGINS)) {
    const r = await req('POST', '/auth/login', { email, password: PASS });
    tok[k] = r.d?.data?.accessToken;
    me[k] = r.d?.data?.user || {};
    record(`AUTH-${k.toUpperCase()}`, `${k} login (${email})`, !!tok[k], me[k].role || r.msg);
  }
  if (!tok.sa || !tok.agent) {
    console.log('Cannot continue without super admin + agent');
    return finish();
  }
  const agentId = me.agent.id;

  // ── 1. Single address, FIELD mode → auto assign ───────
  {
    const { r, id } = await createCase('SINGLE', {
      clientId: OTHER_CLIENT,
      verificationMode: 'FIELD',
      hasCoApplicant: false,
      applicant: party('QA Single Applicant', [
        addr('APP', 'RESIDENTIAL', { flatPlotNo: 'A-101', buildingName: 'Shanti Residency', landmark: 'Near Lake', city: 'Ahmedabad', pincode: '380015' }),
      ]),
      completeRemarks: [],
    });
    record('S1-CREATE', 'Single-address FIELD case created (draft)', r.ok && r.d?.data?.status === 'DRAFT', r.msg || r.d?.data?.status);
    if (id) {
      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'sa');
      const visits = s.d?.data?.visits || [];
      record('S1-VISITS', 'Single address → exactly 1 visit', visits.length === 1, `visits=${visits.length}`);
      const logs = await logsOf(id);
      const autoTried = logs.some((l) => ['AUTO_ASSIGNED'].includes(l.action) || /^Needs manual assign/.test(l.message || ''));
      const assigned = !!visits[0]?.assignedFieldAgentUserId;
      record('S1-AUTO', 'FIELD + 1 address → auto-assign runs', autoTried, `msg="${s.msg}" assignedTo=${visits[0]?.assignedFieldAgentName || '-'}`);
      record('S1-NO-MANUAL-LOG', 'No "Manual assignment" log for eligible case', !logs.some((l) => /^Manual assignment/.test(l.message || '')), '');
      if (visits[0]) {
        if (!assigned) {
          await req('POST', `/physical-verifications/visits/${visits[0].id}/assign-agent`, { fieldAgentUserId: agentId }, 'sa');
        }
        const d = await req('POST', `/physical-verifications/visits/${visits[0].id}/decline`, undefined, 'agent');
        const after = await logsOf(id);
        record('S1-DECLINE-REQUEUE', 'Agent decline on eligible case → auto-assign retried (declining agent excluded)',
          d.ok && after.some((l) => /^After decline/.test(l.message || '') || (l.action === 'AUTO_ASSIGNED' && /decline/i.test(l.message || ''))) &&
          !after.some((l) => /waiting for manual assignment/.test(l.message || '')),
          `${d.s} "${d.msg}" · ${after.find((l) => /decline/i.test(l.message || '') && l.action !== 'AGENT_DECLINED')?.message || ''}`);
      }
    }
  }

  // ── 2. Multi-address FIELD case (SA) ──────────────────
  let multiId = null;
  let keys = {};
  {
    const appRes1 = addr('APP', 'RESIDENTIAL', { flatPlotNo: 'B-12', buildingName: 'Sunrise Apartments', landmark: 'Opp. City Mall', city: 'Ahmedabad', pincode: '380054' });
    const appRes2 = addr('APP', 'RESIDENTIAL', { flatPlotNo: '45', buildingName: 'Green Park Society', landmark: 'Near Temple', city: 'Gandhinagar', pincode: '382010' });
    const appRes3 = addr('APP', 'RESIDENTIAL', { flatPlotNo: '7', buildingName: 'Old Family Home', landmark: 'Main Bazaar', city: 'Rajkot', pincode: '360001' });
    const appOff1 = addr('APP', 'OFFICE', { businessName: 'Patel Traders', flatPlotNo: 'Shop 3', buildingName: 'Market Yard', landmark: 'APMC', city: 'Ahmedabad', pincode: '380022' });
    const appOff2 = addr('APP', 'OFFICE', { businessName: 'Patel Logistics', flatPlotNo: 'Unit 9', buildingName: 'GIDC Estate', landmark: 'Phase 2', city: 'Vatva', pincode: '382445' });
    // Same as applicant residential 1, different spacing/case → must merge into one visit.
    const coRes1 = addr('CO', 'RESIDENTIAL', { flatPlotNo: ' b-12 ', buildingName: 'SUNRISE  Apartments', landmark: 'opp. city mall', city: 'ahmedabad', pincode: '380054' });
    const coRes2 = addr('CO', 'RESIDENTIAL', { flatPlotNo: '22', buildingName: 'Lake View', landmark: 'Kankaria', city: 'Ahmedabad', pincode: '380008' });
    // Same place as applicant residential 1 but OFFICE → must stay a separate visit.
    const coOff1 = addr('CO', 'OFFICE', { businessName: 'Sunrise Tuition', flatPlotNo: 'B-12', buildingName: 'Sunrise Apartments', landmark: 'Opp. City Mall', city: 'Ahmedabad', pincode: '380054' });
    keys = { appRes1, appRes2, appRes3, appOff1, appOff2, coRes1, coRes2, coOff1 };

    const { r, id } = await createCase('MULTI', {
      clientId: OTHER_CLIENT,
      verificationMode: 'FIELD',
      hasCoApplicant: true,
      applicant: party('QA Ramesh Patel', [appRes1, appRes2, appRes3, appOff1, appOff2]),
      coApplicant: party('QA Sita Patel', [coRes1, coRes2, coOff1]),
      completeRemarks: [
        { title: 'Gate code', remark: 'Ask security for flat B-12', addressKey: appRes1.key },
        { title: 'Co-app timing', remark: 'Visit after 6 PM', addressKey: coRes2.key },
        { title: 'Office hours', remark: 'Open 10-7, closed Sunday', addressKey: appOff1.key },
        { title: 'Whole case note', remark: 'Customer prefers Gujarati', addressKey: null },
        { title: 'Stale key', remark: 'Should be moved to whole case', addressKey: 'APP-DOES-NOT-EXIST' },
      ],
    });
    multiId = id;
    record('M1-CREATE', 'Multi-address case created (5 applicant + 3 co-applicant addresses)', r.ok, r.msg || r.d?.data?.status);
    if (id) {
      const g = await req('GET', `/physical-verifications/${id}`, undefined, 'sa');
      const rec = g.d?.data || {};
      record('M1-STORE-APP', 'Applicant stores 5 addresses', rec.applicant?.addresses?.length === 5, `got ${rec.applicant?.addresses?.length}`);
      record('M1-STORE-CO', 'Co-applicant stores 3 addresses', rec.coApplicant?.addresses?.length === 3, `got ${rec.coApplicant?.addresses?.length}`);
      record('M1-LEGACY-MIRROR', 'Legacy residential/office mirror first address of each type',
        rec.applicant?.residential?.flatPlotNo === 'B-12' && rec.applicant?.office?.businessName === 'Patel Traders' &&
        rec.applicant?.hasResidentialAddress === true && rec.applicant?.hasOfficeAddress === true,
        `res=${rec.applicant?.residential?.flatPlotNo} off=${rec.applicant?.office?.businessName}`);
      const remarks = rec.completeRemarks || [];
      record('M1-REMARK-BIND', 'Remarks keep their address key',
        remarks.find((x) => x.title === 'Gate code')?.addressKey === appRes1.key &&
        remarks.find((x) => x.title === 'Co-app timing')?.addressKey === coRes2.key, '');
      record('M1-REMARK-STALE', 'Remark with unknown address key falls back to whole case',
        remarks.find((x) => x.title === 'Stale key')?.addressKey == null, `key=${remarks.find((x) => x.title === 'Stale key')?.addressKey}`);

      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'sa');
      const visits = s.d?.data?.visits || [];
      record('M1-VISIT-COUNT', '8 addresses with 1 duplicate → 7 visits', visits.length === 7, `visits=${visits.length}`);
      const merged = visits.filter((v) => (v.addressSnapshot?.addressKeys || []).length > 1);
      record('M1-MERGE', 'Duplicate applicant/co-applicant residential merged into one visit',
        merged.length === 1 && merged[0].addressSnapshot.addressKeys.includes(appRes1.key) && merged[0].addressSnapshot.addressKeys.includes(coRes1.key),
        `merged visits=${merged.length} parties=${(merged[0]?.addressSnapshot?.parties || []).map((p) => p.label).join(', ')}`);
      const sameSpotOffice = visits.find((v) => (v.addressSnapshot?.addressKeys || []).includes(coOff1.key));
      record('M1-TYPE-SEPARATE', 'Office at the same place as a residence stays its own visit',
        !!sameSpotOffice && sameSpotOffice.addressType === 'OFFICE' && sameSpotOffice.addressSnapshot.addressKeys.length === 1, '');
      record('M1-NO-AUTO', 'Multiple addresses → nothing auto-assigned',
        visits.every((v) => !v.assignedFieldAgentUserId) && !(s.d?.assignment?.assigned?.length), `msg="${s.msg}"`);
      record('M1-MSG', 'Submit message asks for manual assignment', /Assign field agents/i.test(s.msg || ''), s.msg);
      const visitRemarks = (merged[0]?.addressSnapshot?.remarks || []).map((x) => x.title);
      record('M1-SNAP-REMARKS', 'Merged visit carries its address-bound remark only',
        visitRemarks.includes('Gate code') && !visitRemarks.includes('Office hours'), `remarks=${visitRemarks.join(',')}`);
      const logs = await logsOf(id);
      record('M1-LOG-SKIP', 'Activity log records manual assignment reason',
        logs.some((l) => l.action === 'AUTO_ASSIGN_SKIPPED' && /Manual assignment/.test(l.message)), '');
      record('M1-LOG-CALL', 'No mobile → auto call skipped and logged (no real call)',
        await (async () => { await sleep(1500); const l2 = await logsOf(id); return l2.some((l) => /customer mobile missing/i.test(l.message || '')); })(), '');
    }
  }

  // ── 3. Agent flow on the multi-address case ───────────
  if (multiId) {
    const visits = await visitsOf(multiId);
    let okAssign = 0;
    for (const v of visits) {
      const a = await req('POST', `/physical-verifications/visits/${v.id}/assign-agent`, { fieldAgentUserId: agentId, note: 'QA manual assign' }, 'sa');
      if (a.ok) okAssign += 1;
      else console.log('   assign failed', a.s, a.msg);
    }
    record('A1-MANUAL-ASSIGN', 'Super admin manually assigns all 7 visits', okAssign === visits.length, `${okAssign}/${visits.length}`);

    const list = await req('GET', `/physical-verifications/visits/assigned?page=1&limit=100&search=${encodeURIComponent(`QA-TEST-${RUN}-MULTI`)}`, undefined, 'agent');
    const mine = rows(list.d).filter((v) => v.physicalVerificationId === multiId);
    record('A1-AGENT-LIST', 'Agent sees all 7 visits in assigned list', mine.length === visits.length, `got ${mine.length} (status ${list.s})`);

    const coVisit = visits.find((v) => (v.addressSnapshot?.addressKeys || []).includes(keys.coRes2.key));
    if (coVisit) {
      const gv = await req('GET', `/physical-verifications/visits/${coVisit.id}`, undefined, 'agent');
      const snap = gv.d?.data?.addressSnapshot || {};
      record('A1-VISIT-WHO', 'Co-applicant visit names the co-applicant',
        (snap.parties || []).some((p) => p.role === 'CO_APPLICANT' && p.name === 'QA Sita Patel'), JSON.stringify(snap.parties || []));
      record('A1-VISIT-REMARK', 'Co-applicant visit shows its own remark', (snap.remarks || []).some((x) => x.title === 'Co-app timing'), '');
    }

    const declineV = visits.find((v) => (v.addressSnapshot?.addressKeys || []).includes(keys.appRes3.key));
    if (declineV) {
      const d = await req('POST', `/physical-verifications/visits/${declineV.id}/decline`, undefined, 'agent');
      const after = (await visitsOf(multiId)).find((v) => v.id === declineV.id);
      record('A1-DECLINE-MANUAL', 'Decline on multi-address case → waits for manual assign (no auto requeue)',
        d.ok && !after?.assignedFieldAgentUserId && after?.status === 'IN_PROGRESS', `${d.s} "${d.msg}" status=${after?.status}`);
      const forbidden = await req('GET', `/physical-verifications/visits/${declineV.id}`, undefined, 'agent');
      record('A1-DECLINED-HIDDEN', 'Agent can no longer open the declined visit', forbidden.s === 403 || forbidden.s === 404, `status ${forbidden.s}`);
      const re = await req('POST', `/physical-verifications/visits/${declineV.id}/assign-agent`, { fieldAgentUserId: agentId }, 'sa');
      record('A1-REASSIGN', 'Super admin re-assigns the declined visit', re.ok, re.msg);
    }

    let submitted = 0;
    const fails = [];
    for (const v of await visitsOf(multiId)) {
      const res = await agentCompleteVisit(v.id);
      if (res.ok) submitted += 1;
      else fails.push(`${v.addressType}:${res.step}:${res.msg}`);
    }
    record('A1-AGENT-SUBMIT', 'Agent starts trip, ends trip and submits every visit', submitted === 7, fails.join(' | ') || `${submitted}/7`);

    const statuses = (await visitsOf(multiId)).map((v) => v.status);
    const g = await req('GET', `/physical-verifications/${multiId}`, undefined, 'sa');
    record('A1-ROLLUP', 'Parent status rolls up after all visits submitted',
      ['AGENT_SUBMITTED', 'APPROVED'].includes(g.d?.data?.status), `parent=${g.d?.data?.status} visits=${[...new Set(statuses)].join(',')}`);

    // ── 4. Review + complete ─────────────────────────────
    let approved = 0;
    for (const v of await visitsOf(multiId)) {
      if (v.status === 'APPROVED') { approved += 1; continue; }
      const a = await req('POST', `/physical-verifications/visits/${v.id}/approve`, { note: 'QA approved' }, 'sa');
      if (a.ok) approved += 1;
      else console.log('   approve failed', a.s, a.msg);
    }
    record('R1-APPROVE', 'Super admin approves every visit', approved === 7, `${approved}/7`);
    const c = await req('POST', `/physical-verifications/${multiId}/complete`, undefined, 'sa');
    record('R1-COMPLETE', 'Case completed → report generated', c.ok, `${c.s} ${c.msg}`);
    const fin = await req('GET', `/physical-verifications/${multiId}`, undefined, 'sa');
    const rep = fin.d?.data?.reportPayload || {};
    record('R1-STATUS', 'Parent status REPORT_GENERATED', fin.d?.data?.status === 'REPORT_GENERATED', fin.d?.data?.status);
    const rv = rep.visits || [];
    record('R1-REPORT-VISITS', 'Report lists 7 visits with who each covers',
      rv.length === 7 && rv.every((v) => v.partiesLabel), `visits=${rv.length} labels=${rv.map((v) => v.partiesLabel).filter(Boolean).length}`);
    const rr = rep.completeRemarks || [];
    record('R1-REPORT-REMARK-LABEL', 'Report remarks carry address labels',
      rr.find((x) => x.title === 'Gate code')?.addressLabel?.includes('Applicant') &&
      rr.find((x) => x.title === 'Co-app timing')?.addressLabel?.includes('Co-applicant'),
      rr.map((x) => `${x.title}→${x.addressLabel || 'whole'}`).join('; '));
    const locked = await req('POST', `/physical-verifications/visits/${visits[0].id}/assign-agent`, { fieldAgentUserId: agentId }, 'sa');
    record('R1-LOCKED', 'Completed case rejects further assignment', locked.s === 400, `${locked.s} ${locked.msg}`);
  }

  // ── 5. Client admin: FIELD_AND_DOCUMENT with documents per address ─
  if (tok.client) {
    const r1 = addr('APP', 'RESIDENTIAL', { flatPlotNo: '9', buildingName: 'Navrang Flats', landmark: 'Navrangpura', city: 'Ahmedabad', pincode: '380009' });
    const o1 = addr('APP', 'OFFICE', { businessName: 'Shah Pharma', flatPlotNo: '201', buildingName: 'Pharma Hub', landmark: 'SG Highway', city: 'Ahmedabad', pincode: '380060' });
    const { r, id } = await createCase('CLIENT', {
      verificationMode: 'FIELD_AND_DOCUMENT',
      hasCoApplicant: false,
      applicant: party('QA Client Applicant', [r1, o1]),
      documentTypeVerifications: [
        { documentType: 'Electricity Bill', documentPrimaryKey: 'EB-1', remark: 'Home proof', addressKey: r1.key },
        { documentType: 'GST Certificate', documentPrimaryKey: 'GST-1', remark: 'Office proof', addressKey: o1.key },
        { documentType: 'PAN Card', documentPrimaryKey: 'PAN-1', remark: 'Identity', addressKey: null },
      ],
      completeRemarks: [{ title: 'Office note', remark: 'Ask for accounts head', addressKey: o1.key }],
    }, 'client');
    record('C1-CREATE', 'Client admin creates FIELD_AND_DOCUMENT case with documents per address', r.ok, r.msg);
    if (id) {
      const g = await req('GET', `/physical-verifications/${id}`, undefined, 'client');
      const docs = g.d?.data?.documentTypeVerifications || [];
      record('C1-DOC-BIND', 'Documents keep their address keys',
        docs.find((d) => d.documentType === 'Electricity Bill')?.addressKey === r1.key &&
        docs.find((d) => d.documentType === 'GST Certificate')?.addressKey === o1.key &&
        docs.find((d) => d.documentType === 'PAN Card')?.addressKey == null, '');
      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'client');
      const visits = s.d?.data?.visits || [];
      record('C1-VISITS', '2 addresses → 2 visits', visits.length === 2, `visits=${visits.length} ${s.msg}`);
      record('C1-NO-AUTO', 'FIELD_AND_DOCUMENT → never auto-assigned', visits.every((v) => !v.assignedFieldAgentUserId), s.msg);
      const off = visits.find((v) => v.addressType === 'OFFICE');
      record('C1-SNAP-DOCS', 'Office visit carries only the office document',
        (off?.addressSnapshot?.documents || []).map((d) => d.documentType).join(',') === 'GST Certificate',
        (off?.addressSnapshot?.documents || []).map((d) => d.documentType).join(','));
      const other = await req('GET', `/physical-verifications/${multiId}`, undefined, 'client');
      record('C1-ISOLATION', "Client cannot open another client's case", other.s === 403 || other.s === 404, `status ${other.s}`);
    }
  }

  // ── 6. Single address but FIELD_AND_DOCUMENT → manual ─
  {
    const { id } = await createCase('SINGLE-FD', {
      clientId: OTHER_CLIENT,
      verificationMode: 'FIELD_AND_DOCUMENT',
      hasCoApplicant: false,
      applicant: party('QA FD Single', [addr('APP', 'RESIDENTIAL', { flatPlotNo: '1', buildingName: 'Solo House', city: 'Surat', pincode: '395001' })]),
      documentTypeVerifications: [{ documentType: 'Aadhaar', documentPrimaryKey: 'AA-1', addressKey: null }],
    });
    if (id) {
      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'sa');
      const v = s.d?.data?.visits || [];
      record('F1-SINGLE-FD-MANUAL', 'One address but Field + Document mode → manual (not auto)',
        v.length === 1 && !v[0].assignedFieldAgentUserId && /Assign field agents/i.test(s.msg || ''), s.msg);
    }
  }

  // ── 7. Validation + legacy compatibility ──────────────
  {
    const many = Array.from({ length: 16 }, (_, i) => addr('APP', 'RESIDENTIAL', { flatPlotNo: `${i}`, city: 'Pune', pincode: '411001' }));
    const r = await req('POST', '/physical-verifications', baseCase('TOO-MANY', { clientId: OTHER_CLIENT, verificationMode: 'FIELD', applicant: party('QA Too Many', many) }), 'sa');
    record('V1-MAX-15', '16 addresses for one person rejected', r.s === 400, `${r.s} ${r.msg}`);
    if (r.d?.data?.id) created.push({ tag: 'TOO-MANY', id: r.d.data.id });

    const bad = await req('POST', '/physical-verifications', baseCase('BAD-TYPE', {
      clientId: OTHER_CLIENT, verificationMode: 'FIELD',
      applicant: party('QA Bad', [{ key: 'APP-X', addressType: 'WAREHOUSE', city: 'Pune' }]),
    }), 'sa');
    record('V1-BAD-TYPE', 'Unknown address type rejected', bad.s === 400, `${bad.s} ${bad.msg}`);
    if (bad.d?.data?.id) created.push({ tag: 'BAD-TYPE', id: bad.d.data.id });

    const { r: lr, id } = await createCase('LEGACY', {
      clientId: OTHER_CLIENT,
      verificationMode: 'FIELD',
      hasCoApplicant: false,
      applicant: {
        customerName: 'QA Legacy Payload',
        hasResidentialAddress: true,
        hasOfficeAddress: true,
        residential: { flatPlotNo: '5', buildingName: 'Legacy Flats', city: 'Vadodara', pincode: '390001' },
        office: { businessName: 'Legacy Co', flatPlotNo: '8', buildingName: 'Legacy Tower', city: 'Vadodara', pincode: '390002' },
      },
    });
    record('L1-CREATE', 'Old-style payload (residential/office only) accepted', lr.ok, lr.msg);
    if (id) {
      const g = await req('GET', `/physical-verifications/${id}`, undefined, 'sa');
      record('L1-ADDRESSES', 'Old-style payload converted to 2 addresses', g.d?.data?.applicant?.addresses?.length === 2, `got ${g.d?.data?.applicant?.addresses?.length}`);
      const s = await req('POST', `/physical-verifications/${id}/submit`, {}, 'sa');
      record('L1-VISITS', 'Old-style payload → 2 visits, manual assign', (s.d?.data?.visits || []).length === 2 && /Assign field agents/i.test(s.msg || ''), s.msg);
    }

    // Edit draft: removing an address drops its remark binding.
    const ra = addr('APP', 'RESIDENTIAL', { flatPlotNo: '11', buildingName: 'Edit Home', city: 'Surat', pincode: '395002' });
    const rb = addr('APP', 'RESIDENTIAL', { flatPlotNo: '12', buildingName: 'Edit Home 2', city: 'Surat', pincode: '395003' });
    const { id: eid } = await createCase('EDIT', {
      clientId: OTHER_CLIENT, verificationMode: 'FIELD', hasCoApplicant: false,
      applicant: party('QA Edit', [ra, rb]),
      completeRemarks: [{ title: 'For B', remark: 'Bound to second home', addressKey: rb.key }],
    });
    if (eid) {
      const p = await req('PATCH', `/physical-verifications/${eid}`, {
        applicant: party('QA Edit', [ra]),
        completeRemarks: [{ title: 'For B', remark: 'Bound to second home', addressKey: rb.key }],
      }, 'sa');
      const g = await req('GET', `/physical-verifications/${eid}`, undefined, 'sa');
      record('E1-EDIT-REMOVE', 'Removing an address in edit leaves 1 address and unbinds its remark',
        p.ok && g.d?.data?.applicant?.addresses?.length === 1 && g.d?.data?.completeRemarks?.[0]?.addressKey == null,
        `${p.s} addresses=${g.d?.data?.applicant?.addresses?.length} key=${g.d?.data?.completeRemarks?.[0]?.addressKey}`);
    }
  }

  // ── 8. Internal user visibility ───────────────────────
  if (tok.internal && multiId) {
    const g = await req('GET', `/physical-verifications/${multiId}`, undefined, 'internal');
    record('I1-INTERNAL', 'Internal user can open the case (or is blocked by hierarchy scope)', [200, 403].includes(g.s),
      g.s === 200 ? 'visible' : `blocked: ${g.msg}`);
  }

  return finish();
})().catch((e) => {
  console.error(e);
  finish();
});

function finish() {
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.length - pass;
  console.log(`\n${pass} passed, ${fail} failed (run ${RUN})`);
  console.log('Created cases:', created.map((c) => `${c.tag}=${c.id}`).join(', '));
  const out = path.join(__dirname, '..', 'docs', `QA_PHYSICAL_MULTI_ADDRESS_${RUN}.json`);
  fs.writeFileSync(out, JSON.stringify({ run: RUN, base: BASE, pass, fail, results, created }, null, 2));
  console.log('Saved', out);
}
