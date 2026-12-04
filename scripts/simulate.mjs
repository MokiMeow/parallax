// Drive the WO-1042 story through the real HTTP API (no voice). Used for end-to-end checks and to stage screens.
// Usage: node scripts/simulate.mjs <baseUrl> <crewCode> <adminKey> [stopAfterStep]
const [base = 'http://127.0.0.1:8080', crew, admin, stopAt = '99'] = process.argv.slice(2);
if (!crew || !admin) { console.error('usage: simulate.mjs <baseUrl> <crewCode> <adminKey> [stopAfterStep]'); process.exit(2); }
const j = async (path, init = {}) => { const r = await fetch(base + path, init); const b = await r.json(); if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(b)}`); return b; };
const token = async (role, displayName) => (await j('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role, displayName, crewCode: crew }) })).token;
let rev = 1;
const cmd = async (who, command, args = {}) => {
  const headers = { 'content-type': 'application/json', ...(who === 'admin' ? { 'x-admin-key': admin } : { authorization: `Bearer ${who}` }) };
  const r = await j('/api/orders/WO-1042/commands', { method: 'POST', headers, body: JSON.stringify({ command, args, expectedRevision: rev, idempotencyKey: crypto.randomUUID() }) });
  rev = r.order.revision;
  console.log(`${r.result.ok ? 'ok     ' : 'BLOCKED'} ${command.padEnd(20)} ${JSON.stringify(args).padEnd(40)} -> ${r.result.code} (rev ${rev}) ${r.result.message}`);
  return r;
};
const evidence = async (who) => {
  // Smallest valid JPEG (1x1) for local tests.
  const b64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const buf = Buffer.concat([Buffer.from(b64, 'base64'), Buffer.from([0xff, 0xd9])]);
  return j('/api/orders/WO-1042/evidence', { method: 'POST', headers: { 'content-type': 'image/jpeg', authorization: `Bearer ${who}` }, body: buf });
};
await j('/api/admin/reset', { method: 'POST', headers: { 'x-admin-key': admin } });
const field = await token('field', 'Ravi'); const checker = await token('checker', 'Anjali'); const stores = await token('stores', 'Imran');
const steps = [
  async () => { await cmd(field, 'observe', { asset: 'B-12', source: 'speech+camera' }); await cmd(checker, 'observe', { asset: 'B-21', source: 'speech+camera' }); },
  async () => { await cmd(checker, 'observe', { asset: 'B-12', source: 'speech' }); await cmd(field, 'confirm', { asset: 'B-12' }); await cmd(checker, 'confirm', { asset: 'B-12' }); },
  async () => { await cmd(field, 'propose_spare', { sku: 'SK-21' }); await cmd(field, 'propose_spare', { sku: 'SK-12' }); },
  async () => { await cmd(stores, 'stores_readback', { sku: 'SK-21' }); await cmd(stores, 'stores_readback', { sku: 'SK-12' }); await cmd(stores, 'stores_confirm'); },
  async () => { await cmd(field, 'record_progress', { text: 'Old seal removed, shaft sleeve clean', kind: 'progress' }); const t = await evidence(field); await cmd(field, 'attach_evidence', { kind: 'part_tag', uri: t.uri, read: 'SK-12' }); await cmd(field, 'submit_for_review'); },
  async () => { const p = await evidence(field); await cmd(field, 'attach_evidence', { kind: 'completion_photo', uri: p.uri }); await cmd(field, 'submit_for_review'); },
  async () => { await cmd('admin', 'return_job', { reason: 'Photo does not show the seal face. Retake.' }); const p = await evidence(checker); await cmd(checker, 'attach_evidence', { kind: 'completion_photo', uri: p.uri }); await cmd(checker, 'submit_for_review'); },
  async () => { await cmd('admin', 'approve_closure'); await cmd('admin', 'approve_closure'); },
];
for (let i = 0; i < steps.length && i <= Number(stopAt); i++) { console.log(`-- step ${i}`); await steps[i](); }
const inv = await j('/api/inventory');
console.log('inventory SK-12', JSON.stringify(inv['SK-12']));
