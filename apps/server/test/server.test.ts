import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { apply, createSeed, type Command, type Context, type Role } from '@parallax/core';
import { createApp } from '../src/app.js';
import { issueSession, verifySession } from '../src/auth.js';
import { OrderBus } from '../src/bus.js';
import { configureCommands, createCommandExecutor, executeCommand } from '../src/commands.js';
import { readConfig } from '../src/config.js';
import { CloudEvidenceStore, MAX_EVIDENCE_BYTES } from '../src/evidence.js';
import { MemoryRepo } from '../src/repo.js';

const config = readConfig({ SESSION_SECRET: 'unit-test-secret-not-a-credential', CREW_CODE: 'synthetic-crew', ADMIN_KEY: 'synthetic-admin', SERVICE_URL: 'https://service.example.test', AGENT_SA_EMAIL: 'agent@example.test' });
const now = Date.UTC(2026,11,4);
const ctx = (role: Role = 'field', key = 'once', expectedRevision = 1): Context => ({ actor: { role, userId: `test-${role}`, displayName: role, via: role === 'supervisor' ? 'enterprise' : 'web' }, now: new Date(now).toISOString(), idempotencyKey: key, expectedRevision });
function reservableSeed() {
  const seed = createSeed(); let order = seed.orders[0]!; let inventory = seed.inventory;
  const commands: [Command, Role][] = [
    [{ command: 'observe', args: { asset: 'B-12', source: 'scan' } }, 'field'],
    [{ command: 'observe', args: { asset: 'B-12', source: 'scan' } }, 'checker'],
    [{ command: 'confirm', args: { asset: 'B-12' } }, 'field'],
    [{ command: 'confirm', args: { asset: 'B-12' } }, 'checker'],
    [{ command: 'propose_spare', args: { sku: 'SK-12' } }, 'field'],
    [{ command: 'stores_readback', args: { sku: 'SK-12' } }, 'stores'],
  ];
  commands.forEach(([command, role], index) => { const next = apply({ order, inventory }, command, ctx(role, `setup-${index}`, order.revision)); order = next.order; inventory = next.inventory; });
  return { orders: [order, ...seed.orders.slice(1)], inventory };
}
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
async function fixture(options: Partial<Parameters<typeof createApp>[0]> = {}) {
  const repo = options.repo ?? new MemoryRepo(); const bus = options.bus ?? new OrderBus(); const logs: Record<string, string | number | boolean>[] = [];
  const app = await createApp({ config, repo, bus, now: () => now, log: line => logs.push(line), ...options }); apps.push(app);
  const token = (role: 'field' | 'checker' | 'stores') => issueSession({ role, displayName: role, crewCode: config.crewCode }, config, now);
  const headers = (role: 'field' | 'checker' | 'stores') => ({ 'x-session-token': token(role) });
  return { app, repo, bus, logs, token, headers };
}
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

describe('transactional command execution', () => {
  it('MemoryRepo stores replay result and writes nothing on the second request', async () => {
    const repo = new MemoryRepo(); const command: Command = { command: 'observe', args: { asset: 'B-12', source: 'scan' } };
    const first = await repo.execute('WO-1042', command, ctx()); const writes = repo.writes;
    const second = await repo.execute('WO-1042', command, ctx());
    expect(second).toEqual({ ...first, replayed: true }); expect(repo.writes).toBe(writes);
    expect((await repo.getOrder('WO-1042'))?.audit).toHaveLength(1);
  });
  it('two concurrent identical stores confirmations produce one effect and one event', async () => {
    const repo = new MemoryRepo(reservableSeed()); const bus = new OrderBus(); const cb = vi.fn(); bus.onOrderChange(cb);
    const execute = createCommandExecutor(repo, bus); const revision = (await repo.getOrder('WO-1042'))!.revision;
    const [first, second] = await Promise.all([execute('WO-1042', 'stores_confirm', {}, ctx('stores', 'parallel', revision)), execute('WO-1042', 'stores_confirm', {}, ctx('stores', 'parallel', revision))]);
    expect(first.result.ok).toBe(true); expect(second.replayed).toBe(true); expect(repo.writes).toBe(1); expect(cb).toHaveBeenCalledTimes(1);
    expect((await repo.getInventory())['SK-12']).toMatchObject({ onHand: 2, reserved: 1 });
  });
  it('rejected commands are cached and cannot later turn into a different write with the same key', async () => {
    const repo = new MemoryRepo();
    const first = await repo.execute('WO-1042', { command: 'confirm', args: { asset: 'B-12' } }, ctx());
    const second = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx());
    expect(second.result).toEqual(first.result); expect(repo.writes).toBe(1); expect(second.order.revision).toBe(1);
  });
  it('concurrent distinct confirmations cannot overreserve the final available kit', async () => {
    const seed = reservableSeed(); seed.inventory['SK-12']!.onHand = 1;
    const other = structuredClone(seed.orders[0]!); other.id = 'WO-1044'; seed.orders.push(other);
    const repo = new MemoryRepo(seed); const revision = other.revision;
    const results = await Promise.all(['WO-1042', 'WO-1044'].map(id => repo.execute(id, { command: 'stores_confirm', args: {} }, ctx('stores', id, revision))));
    expect(results.filter(r => r.result.ok)).toHaveLength(1); expect(results.find(r => !r.result.ok)?.result.code).toBe('NO_STOCK');
    expect((await repo.getInventory())['SK-12']).toMatchObject({ onHand: 1, reserved: 1 });
  });
  it('repo reads and replay values are defensive copies; reset invalidates old replay keys', async () => {
    const repo = new MemoryRepo(); const first = await repo.execute('WO-1042', { command: 'hold', args: { reason: 'pause' } }, ctx());
    first.order.title = 'mutated'; const inventory = await repo.getInventory(); inventory['SK-12']!.onHand = -99;
    expect((await repo.getInventory())['SK-12']?.onHand).toBe(2); expect((await repo.getOrder('WO-1042'))?.title).not.toBe('mutated');
    await repo.reset(new Date(now).toISOString());
    const replay = await repo.execute('WO-1042', { command: 'hold', args: { reason: 'pause' } }, ctx()); expect(replay.replayed).toBe(false);
  });
  it('Live hook executes through the same transaction and isolates broken subscribers', async () => {
    const repo = new MemoryRepo(); configureCommands(repo);
    const result = await executeCommand('WO-1042', 'observe', { asset: 'B-12', source: 'camera' }, { ...ctx(), actor: { ...ctx().actor, via: 'live' } });
    expect(result.order.audit[0]?.actor.via).toBe('live'); expect(repo.writes).toBe(1);
    const bus = new OrderBus(); bus.onOrderChange(() => { throw new Error('observer failure'); }); const cb = vi.fn(); bus.onOrderChange(cb);
    expect((await createCommandExecutor(repo, bus)('WO-1042', 'hold', { reason: 'pause' }, ctx('field', 'second', 2))).result.ok).toBe(true); expect(cb).toHaveBeenCalledOnce();
  });
});

describe('Fastify API with MemoryRepo', () => {
  it('issues a 12-hour session and verifies signed identity, rejecting tamper, expiry and invalid crew code', async () => {
    const { app } = await fixture();
    const response = await app.inject({ method: 'POST', url: '/api/session', payload: { role: 'checker', displayName: 'Synthetic checker', crewCode: config.crewCode } });
    expect(response.statusCode).toBe(200); const token = response.json<{ token: string }>().token;
    expect(verifySession(token, config, now)).toMatchObject({ role: 'checker', displayName: 'Synthetic checker', via: 'web' });
    expect(() => verifySession(`${token}x`, config, now)).toThrow(); expect(() => verifySession(token, config, now + 12*60*60*1000)).toThrow();
    expect((await app.inject({ method: 'POST', url: '/api/session', payload: { role: 'field', displayName: 'f', crewCode: 'wrong' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/session', payload: { role: 'supervisor', displayName: 's', crewCode: config.crewCode } })).statusCode).toBe(400);
  });
  it('rate limits session issuance and never echoes sensitive request values in errors', async () => {
    const { app } = await fixture(); let status = 0;
    for (let i=0; i<31; i++) {
      const response = await app.inject({ method: 'POST', url: '/api/session', payload: { role: 'field', displayName: 'f', crewCode: 'private-test-value' } });
      expect(response.body).not.toContain('private-test-value'); status = response.statusCode;
    }
    expect(status).toBe(429);
  });
  it('stores cannot confirm asset and web roles cannot approve closure', async () => {
    const { app, headers } = await fixture();
    for (const [role, command, args] of [['stores', 'confirm', { asset: 'B-12' }], ['field', 'approve_closure', {}], ['checker', 'approve_closure', {}], ['stores', 'approve_closure', {}]] as const) {
      const response = await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: headers(role), payload: { command, args, expectedRevision: 1, idempotencyKey: `${role}-${command}` } });
      expect(response.statusCode).toBe(200); expect(response.json().result.code).toBe('NOT_AUTHORIZED');
    }
    expect((await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', payload: {} })).statusCode).toBe(401);
  });
  it('rejects invalid command envelopes and untrusted role, revision or idempotency in model args', async () => {
    const { app, headers, repo } = await fixture();
    const bodies = [
      { command: 'confirm', args: { asset: 'B-12', role: 'supervisor' }, expectedRevision: 1, idempotencyKey: 'bad-role' },
      { command: 'observe', args: { asset: 'B-12', source: 'scan', expectedRevision: 1, idempotencyKey: 'injected' }, expectedRevision: 1, idempotencyKey: 'bad-ctx' },
      { command: 'unknown', args: {}, expectedRevision: 1, idempotencyKey: 'unknown' },
      { command: 'hold', args: { reason: 'x' }, expectedRevision: 0, idempotencyKey: 'zero' },
      { command: 'hold', args: { reason: 'x' }, expectedRevision: 1, idempotencyKey: '' },
      { command: 'hold', args: { reason: 'x' }, expectedRevision: 1, idempotencyKey: 'x', actor: { role: 'supervisor' } },
    ];
    for (const payload of bodies) expect((await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: headers('field'), payload })).statusCode).toBe(400);
    expect((await repo.getOrder('WO-1042'))?.audit).toHaveLength(0);
  });
  it('authenticates agent supervisor with injected ID-token verifier, audience and forwarded user', async () => {
    const verifier = vi.fn(async () => ({ email: config.agentSaEmail, email_verified: true, sub: 'agent-subject' }));
    const { app } = await fixture({ verifier });
    const headers = { authorization: 'Bearer synthetic-id-token', 'x-parallax-user': 'synthetic-supervisor' };
    expect((await app.inject({ url: '/api/agent/orders', headers })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/agent/orders/WO-1042', headers })).statusCode).toBe(200);
    const response = await app.inject({ method: 'POST', url: '/api/agent/orders/WO-1042/commands', headers, payload: { command: 'change_expected_asset', args: { asset: 'B-21', reason: 'correct job' }, expectedRevision: 1, idempotencyKey: 'agent-write' } });
    expect(response.json().result.ok).toBe(true); expect(response.json().order.audit[0].actor).toMatchObject({ role: 'supervisor', via: 'enterprise', userId: 'synthetic-supervisor' });
    expect(verifier).toHaveBeenCalledWith('synthetic-id-token', config.serviceUrl);
  });
  it('agent routes reject wrong email, unverified identity, absent config and verifier failures', async () => {
    for (const claims of [{ email: 'other@example.test', email_verified: true, sub: 's' }, { email: config.agentSaEmail, email_verified: false, sub: 's' }, undefined]) {
      const { app } = await fixture({ verifier: async () => claims });
      expect((await app.inject({ url: '/api/agent/orders', headers: { authorization: 'Bearer synthetic' } })).statusCode).toBe(401);
    }
    const broken = await fixture({ verifier: async () => { throw new Error('internal identity failure'); } });
    const response = await broken.app.inject({ url: '/api/agent/orders', headers: { authorization: 'Bearer synthetic' } }); expect(response.statusCode).toBe(401); expect(response.body).not.toContain('internal');
    const missing = await fixture({ config: { ...config, agentSaEmail: undefined } }); expect((await missing.app.inject({ url: '/api/agent/orders', headers: { authorization: 'Bearer synthetic' } })).statusCode).toBe(401);
  });
  it('admin reset requires configured ADMIN_KEY and admin fallback can execute supervisor commands', async () => {
    const { app, headers } = await fixture();
    for (const headers of [{}, { ADMIN_KEY: 'wrong' }]) expect((await app.inject({ method: 'POST', url: '/api/admin/reset', headers })).statusCode).toBe(401);
    await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: headers('field'), payload: { command: 'observe', args: { asset: 'B-21', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'before-reset' } });
    expect((await app.inject({ method: 'POST', url: '/api/admin/reset', headers: { ADMIN_KEY: config.adminKey } })).json()).toEqual({ ok: true });
    expect((await app.inject('/api/orders/WO-1042')).json().revision).toBe(1);
    const response = await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: { ADMIN_KEY: config.adminKey }, payload: { command: 'change_expected_asset', args: { asset: 'B-21', reason: 'demo' }, expectedRevision: 1, idempotencyKey: 'admin-change' } }); expect(response.json().result.ok).toBe(true);
    const disabled = await fixture({ config: { ...config, adminKey: undefined } }); expect((await disabled.app.inject({ method: 'POST', url: '/api/admin/reset', headers: { ADMIN_KEY: 'anything' } })).statusCode).toBe(401);
  });
  it('public demo reset is 404 unless DEMO_PUBLIC_RESET=1', async () => {
    const off = await fixture(); expect((await off.app.inject({ method: 'POST', url: '/api/demo/reset' })).statusCode).toBe(404);
    expect(readConfig({ DEMO_PUBLIC_RESET: 'true' }).demoPublicReset).toBe(false);
    expect(readConfig({ DEMO_PUBLIC_RESET: '1' }).demoPublicReset).toBe(true);
  });
  it('public demo reset resets the seed, then holds a 30 s global cooldown and a 2 per minute IP limit', async () => {
    let t = now; const on = await fixture({ config: { ...config, demoPublicReset: true }, now: () => t });
    await on.app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: on.headers('field'), payload: { command: 'observe', args: { asset: 'B-21', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'pre-demo-reset' } });
    expect((await on.app.inject('/api/orders/WO-1042')).json().revision).toBeGreaterThan(1);
    const first = await on.app.inject({ method: 'POST', url: '/api/demo/reset' }); expect(first.statusCode).toBe(200); expect(first.json()).toEqual({ ok: true });
    expect((await on.app.inject('/api/orders/WO-1042')).json().revision).toBe(1);
    t += 10_000; const cooling = await on.app.inject({ method: 'POST', url: '/api/demo/reset' });
    expect(cooling.statusCode).toBe(429); expect(cooling.json().error).toMatch(/Try again in 20 seconds/); expect(cooling.headers['retry-after']).toBe('20');
    t += 25_000; const limited = await on.app.inject({ method: 'POST', url: '/api/demo/reset' }); expect(limited.statusCode).toBe(429); expect(limited.json().error).toMatch(/Too many requests/);
  });
  describe('demo partner', () => {
    const on = () => fixture({ config: { ...config, demoPublicReset: true } });
    const partner = (f: Awaited<ReturnType<typeof on>>, payload: unknown) => f.app.inject({ method: 'POST', url: '/api/demo/partner', payload: payload as object });
    const field = (f: Awaited<ReturnType<typeof on>>, payload: object) => f.app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: f.headers('field'), payload });
    it('is 404 unless DEMO_PUBLIC_RESET=1', async () => {
      const off = await fixture(); expect((await partner(off, { action: 'read', asset: 'B-12' })).statusCode).toBe(404);
    });
    it('rejects anything but read or confirm, and any asset but B-12 or B-21', async () => {
      const f = await on();
      for (const bad of [{ action: 'read', asset: 'B-99' }, { action: 'read' }, { action: 'hold' }, { action: 'read', asset: 'B-12', order: 'WO-9' }, { action: 'read', asset: 'b-12' }]) expect((await partner(f, bad)).statusCode).toBe(400);
    });
    it('confirm before any reading is refused with 409', async () => {
      const f = await on(); expect((await partner(f, { action: 'confirm' })).statusCode).toBe(409);
    });
    it('a misread against the field reading raises the ASSET_MISMATCH hold, audited as the demo partner', async () => {
      const f = await on(); await field(f, { command: 'observe', args: { asset: 'B-12', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'f1' });
      const r = await partner(f, { action: 'read', asset: 'B-21' }); expect(r.statusCode).toBe(200);
      const { order } = r.json(); expect(order.holds.map((h: { code: string }) => h.code)).toContain('ASSET_MISMATCH');
      expect(order.observations.checker).toMatchObject({ asset: 'B-21', by: 'demo-partner' });
      expect(order.audit.at(-1).actor).toMatchObject({ role: 'checker', via: 'demo' });
    });
    it('both confirmations after matching reads verify the order, and the rules still apply', async () => {
      const f = await on(); const seen: string[] = []; f.bus.onOrderChange(c => { seen.push(c.order.audit.at(-1)!.command); });
      await field(f, { command: 'observe', args: { asset: 'B-12', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'f1' });
      await partner(f, { action: 'read', asset: 'B-21' }); await partner(f, { action: 'read', asset: 'B-12' });
      const rev = (await f.app.inject('/api/orders/WO-1042')).json().revision;
      expect((await field(f, { command: 'confirm', args: { asset: 'B-12' }, expectedRevision: rev, idempotencyKey: 'f2' })).json().result.ok).toBe(true);
      const c = await partner(f, { action: 'confirm' }); expect(c.json().result.ok).toBe(true);
      const o = c.json().order; expect(o.confirmations).toEqual({ field: o.revision, checker: o.revision }); expect(o.holds).toEqual([]);
      expect(seen).toEqual(['observe', 'observe', 'observe', 'confirm', 'confirm']);
    });
  });
  it('SSE emits order and inventory after a command and replay emits no duplicate event', async () => {
    const { app, bus, headers } = await fixture(); const subscribed = vi.spyOn(bus, 'onOrderChange'); await app.ready();
    const stream = app.inject({ method: 'GET', url: '/api/stream' });
    const responsePromise = stream.then(response => response);
    await vi.waitFor(() => expect(subscribed).toHaveBeenCalledOnce());
    const tokenHeaders = headers('field'); const payload = { command: 'observe', args: { asset: 'B-12', source: 'scan' }, expectedRevision: 1, idempotencyKey: 'sse-command' };
    await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: tokenHeaders, payload });
    await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: tokenHeaders, payload });
    await app.close(); const response = await responsePromise;
    expect(response.headers['content-type']).toBe('text/event-stream'); expect(response.body.match(/event: order/g)).toHaveLength(1); expect(response.body.match(/event: inventory/g)).toHaveLength(1); expect(response.body).toContain('WO-1042');
  });
  it('evidence rejects over 1.5 MB, non-JPEG MIME, forged JPEG bytes and unauthenticated uploads', async () => {
    const { app, headers } = await fixture(); const route = '/api/orders/WO-1042/evidence';
    expect((await app.inject({ method: 'POST', url: route, headers: { ...headers('field'), 'content-type': 'image/jpeg' }, payload: Buffer.alloc(MAX_EVIDENCE_BYTES+1) })).statusCode).toBe(413);
    expect((await app.inject({ method: 'POST', url: route, headers: { ...headers('field'), 'content-type': 'image/png' }, payload: Buffer.from('not-jpeg') })).statusCode).toBe(415);
    expect((await app.inject({ method: 'POST', url: route, headers: { ...headers('field'), 'content-type': 'image/jpeg' }, payload: Buffer.from('not-jpeg') })).statusCode).toBe(415);
    expect((await app.inject({ method: 'POST', url: route, headers: { 'content-type': 'image/jpeg' }, payload: Buffer.from([255,216,255,217]) })).statusCode).toBe(401);
  });
  it('local evidence upload roundtrips exact JPEG bytes; rejects stores, missing and closed order', async () => {
    const { app, headers } = await fixture(); const jpeg = Buffer.from([255,216,255,224,0,2,255,217]);
    const upload = (id: string, role: 'field' | 'stores' = 'field') => app.inject({ method: 'POST', url: `/api/orders/${id}/evidence`, headers: { ...headers(role), 'content-type': 'image/jpeg' }, payload: jpeg });
    const response = await upload('WO-1042'); expect(response.statusCode).toBe(200);
    const { uri, url } = response.json(); expect(uri).toBe(url); const image = await app.inject(url); expect(image.headers['content-type']).toBe('image/jpeg'); expect(image.rawPayload).toEqual(jpeg);
    expect((await upload('WO-1042', 'stores')).statusCode).toBe(403); expect((await upload('WO-9999')).statusCode).toBe(404); expect((await upload('WO-1038')).statusCode).toBe(409);
  });
  it('metrics endpoint includes section 7 fields per order and overall', async () => {
    const { app } = await fixture(); const response = await app.inject('/api/metrics'); expect(response.statusCode).toBe(200);
    const body = response.json(); expect(Object.keys(body.perOrder)).toEqual(['WO-1042', 'WO-1043', 'WO-1038']);
    for (const field of ['timeToConfirmMs', 'holdsByCode', 'falseHolds', 'wrongSpareBlocks', 'readbackMismatches', 'returnedJobs', 'toolCallLatencyMs', 'commandsByChannel']) expect(body.overall).toHaveProperty(field);
  });
  it('orders return derived statuses, inventory and bounded errors without stack traces', async () => {
    const { app, repo, headers, logs } = await fixture();
    expect((await app.inject('/api/orders')).json().map((o: { status: string }) => o.status)).toEqual(['verifying', 'verified', 'closed']);
    expect((await app.inject('/api/inventory')).json()['SK-12'].onHand).toBe(2);
    expect((await app.inject('/api/orders/WO-9999')).statusCode).toBe(404);
    vi.spyOn(repo, 'getOrder').mockRejectedValueOnce(new Error('secret diagnostic stack'));
    const failed = await app.inject('/api/orders/WO-1042'); expect(failed.statusCode).toBe(500); expect(failed.body).toBe('{"error":"Request failed."}');
    const tokenHeaders = headers('field'); await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: tokenHeaders, payload: { command: 'hold', args: { reason: 'private note' }, expectedRevision: 1, idempotencyKey: 'do-not-log-this-key' } });
    expect(logs[0]).toMatchObject({ severity: 'INFO', event: 'command', orderId: 'WO-1042', command: 'hold', ok: true, code: 'OK', revisionBefore: 1, revisionAfter: 1 });
    expect(JSON.stringify(logs)).not.toContain('private note'); expect(JSON.stringify(logs)).not.toContain('do-not-log-this-key'); expect(JSON.stringify(logs)).not.toContain(tokenHeaders['x-session-token']);
    expect(failed.headers['x-content-type-options']).toBe('nosniff');
  });
  it('serves built web static files and SPA fallback while API unknowns remain 404', async () => {
    const root = await mkdtemp(join(tmpdir(), 'parallax-w1-static-'));
    try {
      await writeFile(join(root, 'index.html'), '<!doctype html><title>Parallax fixture</title>', 'utf8');
      const { app } = await fixture({ staticRoot: root });
      expect((await app.inject('/')).body).toContain('Parallax fixture');
      expect((await app.inject({ url: '/field', headers: { accept: 'text/html' } })).body).toContain('Parallax fixture');
      expect((await app.inject({ url: '/api/unknown', headers: { accept: 'text/html' } })).statusCode).toBe(404);
      await app.close();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('real HTTP listener serves the same API on loopback and closes cleanly', async () => {
    const { app } = await fixture(); const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(`${address}/api/orders/WO-1043`); expect(response.status).toBe(200); expect((await response.json() as { id: string }).id).toBe('WO-1043'); await app.close();
  });
  it('HTTP lifecycle closes through the agent route and concurrent closure replay consumes one kit', async () => {
    const verifier = vi.fn(async () => ({ email: config.agentSaEmail, email_verified: true, sub: 'synthetic-supervisor' }));
    const { app, headers, repo } = await fixture({ verifier });
    const actors = { field: headers('field'), checker: headers('checker'), stores: headers('stores'), supervisor: { authorization: 'Bearer synthetic-agent-identity' } };
    let revision = 1; let seq = 0;
    const send = async (command: string, args: Record<string, unknown>, role: Role = 'field', expectedRevision = revision) => {
      const response = await app.inject({ method: 'POST', url: `/api/${role === 'supervisor' ? 'agent/' : ''}orders/WO-1042/commands`, headers: actors[role], payload: { command, args, expectedRevision, idempotencyKey: `http-${++seq}` } });
      expect(response.statusCode).toBe(200); const body = response.json(); revision = body.order.revision; return body;
    };
    await send('observe', { asset: 'B-21', source: 'camera' }, 'checker'); await send('hold', { reason: 'lookalike' }, 'checker');
    await send('observe', { asset: 'B-12', source: 'scan' }); expect((await send('observe', { asset: 'B-12', source: 'scan' }, 'checker', 1)).result.ok).toBe(true);
    await send('resume', {}, 'checker'); await send('confirm', { asset: 'B-12' }); await send('confirm', { asset: 'B-12' }, 'checker');
    expect((await send('propose_spare', { sku: 'SK-21' })).result.code).toBe('WRONG_SPARE'); await send('propose_spare', { sku: 'SK-12' });
    expect((await send('stores_readback', { sku: 'SK-21' }, 'stores')).result.code).toBe('READBACK_MISMATCH'); await send('stores_readback', { sku: 'SK-12' }, 'stores'); await send('stores_confirm', {}, 'stores');
    const jpeg = Buffer.from([255,216,255,224,0,2,255,217]);
    const uploaded = await app.inject({ method: 'POST', url: '/api/orders/WO-1042/evidence', headers: { ...actors.field, 'content-type': 'image/jpeg' }, payload: jpeg }); expect(uploaded.statusCode).toBe(200);
    const uri = uploaded.json().uri;
    await send('attach_evidence', { kind: 'part_tag', uri, read: 'SK-12' }); await send('attach_evidence', { kind: 'completion_photo', uri });
    await send('submit_for_review', {}); await send('return_job', { reason: 'Recheck completion photo' }, 'supervisor'); await send('submit_for_review', {});
    const payload = { command: 'approve_closure', args: {}, expectedRevision: revision, idempotencyKey: 'http-close-once' };
    const before = repo instanceof MemoryRepo ? repo.writes : 0;
    const [a,b] = await Promise.all([app.inject({ method: 'POST', url: '/api/agent/orders/WO-1042/commands', headers: actors.supervisor, payload }), app.inject({ method: 'POST', url: '/api/agent/orders/WO-1042/commands', headers: actors.supervisor, payload })]);
    expect(a.json()).toEqual(b.json()); expect(a.json().result).toMatchObject({ ok: true, receiptId: expect.stringMatching(/^RC-[0-9a-f]{10}$/) });
    if (repo instanceof MemoryRepo) expect(repo.writes).toBe(before+1);
    expect((await app.inject('/api/inventory')).json()['SK-12']).toMatchObject({ onHand: 1, reserved: 0 });
    expect((await send('approve_closure', {}, 'supervisor')).result.receiptId).toBe(a.json().result.receiptId);
    const measured = (await app.inject('/api/metrics')).json().overall; expect(measured).toMatchObject({ wrongSpareBlocks: 1, readbackMismatches: 1, returnedJobs: 1 }); expect(measured.commandsByChannel.enterprise).toBeGreaterThan(0);
  });
});

describe('environment and Cloud Storage integration', () => {
  it('production refuses missing secrets; config reads only documented environment settings', () => {
    expect(() => readConfig({ NODE_ENV: 'production' })).toThrow('SESSION_SECRET and CREW_CODE');
    expect(() => readConfig({ NODE_ENV: 'production', SESSION_SECRET: 'synthetic' })).toThrow();
    expect(() => readConfig({ PORT: 'broken' })).toThrow(); expect(() => readConfig({ REPO: 'unsupported' })).toThrow();
    expect(readConfig({ ...{ NODE_ENV: 'production', SESSION_SECRET: 'test-secret', CREW_CODE: 'test-crew', PORT: '9090', REPO: 'firestore', GOOGLE_CLOUD_PROJECT: 'synthetic-project', EVIDENCE_BUCKET: 'test-bucket', ADMIN_KEY: 'admin', SERVICE_URL: 'https://example.test', AGENT_SA_EMAIL: 'agent@example.test' } })).toMatchObject({ production: true, port: 9090, repo: 'firestore', project: 'synthetic-project', evidenceBucket: 'test-bucket' });
    expect(readConfig({}).crewCode).toBe('');
  });
  it('Cloud Storage saves evidence at contract path and requests a 15-minute V4 read URL', async () => {
    const save = vi.fn(async () => undefined); const getSignedUrl = vi.fn(async () => ['https://storage.example.test/signed']); const file = vi.fn((_name: string) => ({ save, getSignedUrl })); const bucket = vi.fn((_name: string) => ({ file }));
    const store = new CloudEvidenceStore('synthetic-bucket', { bucket } as unknown as ConstructorParameters<typeof CloudEvidenceStore>[1]);
    const bytes = Buffer.from([255,216,255,217]); const location = await store.put('WO-1042', bytes, now);
    expect(bucket).toHaveBeenCalledWith('synthetic-bucket'); expect(file.mock.calls[0]?.[0]).toMatch(/^evidence\/WO-1042\/[\w-]+\.jpg$/);
    expect(save).toHaveBeenCalledWith(bytes, { resumable: false, contentType: 'image/jpeg' }); expect(getSignedUrl).toHaveBeenCalledWith({ version: 'v4', action: 'read', expires: now+900000 });
    expect(location).toMatchObject({ uri: expect.stringMatching(/^gs:\/\/synthetic-bucket\/evidence\/WO-1042\//), url: 'https://storage.example.test/signed' });
  });
});

describe('session header (Cloud Run)', () => {
  it('accepts x-session-token and still accepts Authorization: Bearer for local clients', async () => {
    const { app, token } = await fixture();
    const post = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: { 'content-type': 'application/json', ...headers }, payload: { command: 'observe', args: { asset: 'B-12', source: 'scan' }, expectedRevision: 1, idempotencyKey: crypto.randomUUID() } });
    expect((await post({ 'x-session-token': token('field') })).statusCode).not.toBe(401);
    expect((await post({ authorization: `Bearer ${token('field')}` })).statusCode).not.toBe(401);
    expect((await post({ 'x-session-token': 'not-a-token' })).statusCode).toBe(401);
    expect((await post({})).statusCode).toBe(401);
  });
  it('serves /api/health because Cloud Run reserves /healthz', async () => {
    const { app } = await fixture();
    expect((await app.inject({ url: '/api/health' })).json()).toEqual({ ok: true, demo: { partner: false } });
  });
});

describe('content security policy', () => {
  it('lets the page play the spoken handover from a blob: URL', async () => {
    const { app } = await fixture();
    const csp = String((await app.inject({ url: '/api/health' })).headers['content-security-policy']);
    expect(csp).toMatch(/media-src 'self' blob:/);
    expect(csp).toMatch(/img-src 'self' data: blob:/);
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp).not.toMatch(/script-src[^;]*blob:/);
  });
});
