import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const start = (env) => spawn(process.execPath, [entry], { env: { SystemRoot: process.env.SystemRoot, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const disabled = start({ NODE_ENV: 'production' });
const productionExit = once(disabled, 'exit');
disabled.stderr.resume(); disabled.stdout.resume();
assert.equal((await productionExit)[0], 1, 'production must refuse missing session configuration');

const devToken = 'smoke-only-synthetic-local-agent-token';
const child = start({ NODE_ENV: 'test', PORT: '0', REPO: 'memory', LIVE_BACKEND: 'off', AGENT_DEV_TOKEN: devToken, SESSION_SECRET: 'smoke-only-synthetic-secret', CREW_CODE: 'smoke-only-synthetic-crew' });
const closed = once(child, 'exit');
const timeout = setTimeout(() => child.kill(), 15000);
try {
  const port = await new Promise((resolve, reject) => {
    let buffer = '';
    child.stdout.on('data', bytes => {
      buffer += bytes.toString();
      const lines = buffer.split('\n'); buffer = lines.pop() ?? '';
      for (const line of lines) {
        const log = JSON.parse(line);
        if (log.event === 'listening') resolve(log.port);
      }
    });
    child.on('exit', () => reject(new Error('Built server exited before listening.')));
    child.on('error', reject);
  });
  child.stderr.resume();
  const base = `http://127.0.0.1:${port}`;
  const proof = await fetch(`${base}/api/proof`); assert.equal(proof.status, 200);
  const proofBody = await proof.json(); assert.equal(proofBody.benchmark.sha256, '67fbbcf08f373693d0c57c4fc7a4d33343374e967b66e46248e2928d756bebb3');
  assert.equal(proofBody.live.sessions, 0);
  const summaryRequest = () => fetch(`${base}/api/handover/summary`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: 'hi' }) });
  const summary = await summaryRequest(); assert.equal(summary.status, 200);
  const note = await summary.json(); assert.equal(note.model, 'template'); assert.equal(note.lang, 'hi');
  assert.deepEqual(await (await summaryRequest()).json(), note);
  assert.equal((await fetch(`${base}/api/agent/orders`, { headers: { authorization: `Bearer ${devToken}` } })).status, 200);
  assert.equal((await fetch(`${base}/api/agent/orders`, { headers: { authorization: 'Bearer wrong-dev-token' } })).status, 401);
  const orders = await fetch(`${base}/api/orders`); assert.equal(orders.status, 200); assert.equal((await orders.json()).length, 3);
  const session = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'checker', displayName: 'Synthetic checker', crewCode: 'smoke-only-synthetic-crew' }) });
  assert.equal(session.status, 200); const { token } = await session.json();
  const command = await fetch(`${base}/api/orders/WO-1042/commands`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ command: 'observe', args: { asset: 'B-21', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'built-smoke' }) });
  assert.equal(command.status, 200); const body = await command.json(); assert.equal(body.order.revision, 2); assert.equal(body.order.holds[0].code, 'ASSET_MISMATCH');
  const attach = async (uri, key) => {
    const response = await fetch(`${base}/api/orders/WO-1042/commands`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ command: 'attach_evidence', args: { kind: 'completion_photo', uri }, expectedRevision: 2, idempotencyKey: key }) });
    assert.equal(response.status, 200); return response.json();
  };
  const rejected = await attach('gs://fabricated/photo', 'built-unknown');
  assert.equal(rejected.result.code, 'EVIDENCE_UNKNOWN'); assert.equal(rejected.result.ok, false);
  assert.equal(rejected.order.revision, 2); assert.equal(rejected.order.audit.at(-1).code, 'EVIDENCE_UNKNOWN');
  assert.deepEqual(await attach('gs://fabricated/photo', 'built-unknown'), rejected);
  const jpeg = Buffer.from([255,216,255,224,0,2,255,217]);
  const upload = await fetch(`${base}/api/orders/WO-1042/evidence`, { method: 'POST', headers: { 'content-type': 'image/jpeg', authorization: `Bearer ${token}` }, body: jpeg });
  assert.equal(upload.status, 200); const location = await upload.json();
  assert.deepEqual(Buffer.from(await (await fetch(base + location.url)).arrayBuffer()), jpeg);
  // Registered evidence reaches the core reservation check, proving main wires the shared store.
  assert.equal((await attach(location.uri, 'built-known')).result.code, 'RESERVATION_REQUIRED');
  process.stdout.write('Built server smoke passed: production config refusal, loopback HTTP, proof, cached Hindi template, local agent auth, session, command, hold, evidence provenance, audited replay and JPEG roundtrip.\n');
} finally {
  clearTimeout(timeout); child.kill(); await closed;
}
