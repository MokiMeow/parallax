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

const child = start({ NODE_ENV: 'test', PORT: '0', REPO: 'memory', SESSION_SECRET: 'smoke-only-synthetic-secret', CREW_CODE: 'smoke-only-synthetic-crew' });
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
  const orders = await fetch(`${base}/api/orders`); assert.equal(orders.status, 200); assert.equal((await orders.json()).length, 3);
  const session = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'checker', displayName: 'Synthetic checker', crewCode: 'smoke-only-synthetic-crew' }) });
  assert.equal(session.status, 200); const { token } = await session.json();
  const command = await fetch(`${base}/api/orders/WO-1042/commands`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ command: 'observe', args: { asset: 'B-21', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'built-smoke' }) });
  assert.equal(command.status, 200); const body = await command.json(); assert.equal(body.order.revision, 2); assert.equal(body.order.holds[0].code, 'ASSET_MISMATCH');
  process.stdout.write('Built server smoke passed: production config refusal, loopback HTTP, session, command and hold.\n');
} finally {
  clearTimeout(timeout); child.kill(); await closed;
}
