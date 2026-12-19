/**
 * Delete QA test cases by id.
 * Usage: node scripts/qa-pv-cleanup.js <id> [id...]
 *        node scripts/qa-pv-cleanup.js --report docs/QA_PHYSICAL_MULTI_ADDRESS_<RUN>.json
 */
const fs = require('fs');
const BASE = process.env.QA_BASE_URL || 'http://localhost:3200/api';

(async () => {
  let ids = process.argv.slice(2);
  if (ids[0] === '--report') {
    const rep = JSON.parse(fs.readFileSync(ids[1], 'utf8'));
    ids = rep.created ? rep.created.map((c) => c.id) : Object.values(rep.ids?.cases ?? {});
  }
  const l = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.QA_SA || 'superadmin@gmail.com', password: process.env.QA_PASSWORD || 'Test@123' }),
  });
  const t = (await l.json()).data.accessToken;
  for (const id of ids) {
    const r = await fetch(`${BASE}/physical-verifications/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } });
    console.log('delete', id, r.status);
  }
})();
