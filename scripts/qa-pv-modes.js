/**
 * Replays the client form payload for each verification mode and checks create + submit.
 * Usage: node scripts/qa-pv-modes.js   (deletes the cases it creates)
 */
const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';
const PASS = process.env.QA_PASSWORD || 'Test@123';

async function req(method, p, body, token) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => null);
  return { s: r.status, d, msg: Array.isArray(d?.message) ? d.message.join('; ') : d?.message };
}
const login = async (email) => (await req('POST', '/auth/login', { email, password: PASS })).d?.data?.accessToken;

const block = (extra = {}) => ({ flatPlotNo: '', buildingName: '', landmark: '', state: '', city: '', pincode: '', businessName: '', address: '', ...extra });
const filled = (extra = {}) => block({ flatPlotNo: '12', buildingName: 'Shiv Park', landmark: 'Near School', state: 'Gujarat', city: 'Ahmedabad', pincode: '380015', ...extra });

function payload(mode, tag) {
  const isDoc = mode === 'DOCUMENT';
  const res = { key: 'APP-QA-RES', addressType: 'RESIDENTIAL', ...filled() };
  const off = { key: 'APP-QA-OFF', addressType: 'OFFICE', ...filled({ businessName: 'QA Traders', flatPlotNo: 'Shop 4', pincode: '380054' }) };
  return {
    physicalVerificationType: '1cb65a97-e35e-4c34-96de-3a5645da7ac4',
    verificationSubCategory: '7822f456-fd34-43b2-9592-b2dc83e0fed6',
    verificationSelections: [{ verificationTypeId: '1cb65a97-e35e-4c34-96de-3a5645da7ac4', verificationSubCategoryId: '7822f456-fd34-43b2-9592-b2dc83e0fed6' }],
    verificationMode: mode,
    fiType: '',
    requestNumber: `QA-TEST-MODE-${tag}`,
    product: 'LAP',
    applicant: {
      customerName: 'QA Rijvan', agreementNumber: `QA-TEST-MODE-${tag}`, product: 'LAP',
      primaryMobile: '', secondaryMobile: '', email: 'client@yopmail.com', secondaryEmail: '', mobile: '', alternateNumber: '',
      hasResidentialAddress: !isDoc, hasOfficeAddress: mode === 'FIELD_AND_DOCUMENT',
      // The exact shape that used to fail: legacy block carrying the address-list key / type.
      residential: isDoc ? { ...block(), key: 'APP-MXUA80KIUMA4K9', addressType: 'RESIDENTIAL' } : { ...res },
      office: mode === 'FIELD_AND_DOCUMENT' ? { ...off } : block(),
      addresses: isDoc ? [] : mode === 'FIELD' ? [res] : [res, off],
    },
    hasCoApplicant: false,
    coApplicant: { customerName: '', hasResidentialAddress: false, hasOfficeAddress: false, residential: block(), office: block(), addresses: [] },
    completeRemarks: [
      { title: 'Whole case', remark: 'Testing document', addressKey: null },
      ...(isDoc ? [] : [{ title: 'Home', remark: 'Ring twice', addressKey: 'APP-QA-RES' }]),
    ],
    completeRemark: 'Whole case: Testing document',
    documentTypeVerifications:
      mode === 'FIELD'
        ? []
        : [
            { documentType: 'PAN', documentPrimaryKey: '1234', remark: 'identity', fileName: 'pan.png', addressKey: null, fileUrl: '/api/users/documents/view/qa-pan.png' },
            ...(mode === 'FIELD_AND_DOCUMENT'
              ? [{ documentType: 'GST', documentPrimaryKey: 'GST1', remark: 'office proof', fileName: 'gst.png', addressKey: 'APP-QA-OFF', fileUrl: '/api/users/documents/view/qa-gst.png' }]
              : []),
          ],
  };
}

(async () => {
  const client = await login(process.env.QA_CLIENT || 'client@yopmail.com');
  const sa = await login(process.env.QA_SA || 'superadmin@gmail.com');
  const created = [];
  let fail = 0;
  const check = (ok, label, detail = '') => {
    if (!ok) fail += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
  };

  for (const mode of ['DOCUMENT', 'FIELD', 'FIELD_AND_DOCUMENT']) {
    const c = await req('POST', '/physical-verifications', payload(mode, mode), client);
    check(c.s === 201, `${mode}: create`, c.s === 201 ? '' : `${c.s} ${c.msg}`);
    const id = c.d?.data?.id;
    if (!id) continue;
    created.push(id);

    const g = await req('GET', `/physical-verifications/${id}`, undefined, client);
    const rec = g.d?.data || {};
    check(!('key' in (rec.applicant?.residential || {})), `${mode}: stored residential has no address-list key`);

    // Round-trip: send back what the API returned (what an edit screen does).
    const back = await req('PATCH', `/physical-verifications/${id}`, {
      applicant: rec.applicant, coApplicant: rec.coApplicant, hasCoApplicant: rec.hasCoApplicant,
      completeRemarks: rec.completeRemarks, documentTypeVerifications: rec.documentTypeVerifications,
    }, client);
    check(back.ok !== false && back.s < 300, `${mode}: edit round-trip`, back.s < 300 ? '' : `${back.s} ${back.msg}`);

    const s = await req('POST', `/physical-verifications/${id}/submit`, {}, client);
    const visits = s.d?.data?.visits || [];
    const expected = { DOCUMENT: 0, FIELD: 1, FIELD_AND_DOCUMENT: 2 }[mode];
    check(s.s < 300 && visits.length === expected, `${mode}: submit → ${expected} visit(s)`, `${s.s} "${s.msg}" visits=${visits.length}`);

    const after = (await req('GET', `/physical-verifications/${id}`, undefined, client)).d?.data || {};
    const docs = after.documentTypeVerifications || [];
    const remarks = after.completeRemarks || [];
    if (mode === 'DOCUMENT') {
      check(docs.length === 1 && remarks.length === 1, `${mode}: 1 document + 1 remark kept, no addresses`, `docs=${docs.length} remarks=${remarks.length} addresses=${after.applicant?.addresses?.length}`);
    } else if (mode === 'FIELD') {
      check(docs.length === 0 && remarks.find((r) => r.title === 'Home')?.addressKey === 'APP-QA-RES', `${mode}: no documents, address remark bound`);
    } else {
      check(docs.find((d) => d.documentType === 'GST')?.addressKey === 'APP-QA-OFF' && docs.find((d) => d.documentType === 'PAN')?.addressKey == null,
        `${mode}: office document bound to office, PAN whole case`);
      const off = visits.find((v) => v.addressType === 'OFFICE');
      check((off?.addressSnapshot?.documents || []).map((d) => d.documentType).join() === 'GST', `${mode}: office visit carries GST only`);
    }
  }

  for (const id of created) await req('DELETE', `/physical-verifications/${id}`, undefined, sa);
  console.log(`\n${fail ? fail + ' failed' : 'all passed'} · cleaned up ${created.length} case(s)`);
})();
