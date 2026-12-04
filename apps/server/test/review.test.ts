import { afterEach, expect, it, vi } from 'vitest';
import { createSeed, type Context } from '@parallax/core';
import { createApp } from '../src/app.js';
import { issueSession } from '../src/auth.js';
import { configureCommands, executeCommand } from '../src/commands.js';
import { readConfig } from '../src/config.js';
import { CloudEvidenceStore, MemoryEvidenceStore } from '../src/evidence.js';
import { MemoryRepo } from '../src/repo.js';

const config = readConfig({ SESSION_SECRET: 'synthetic-test', CREW_CODE: 'synthetic-crew', SERVICE_URL: 'https://service.example.test', AGENT_SA_EMAIL: 'agent@example.test' });
const now = Date.UTC(2026, 11, 4);
const ctx: Context = { actor: { role: 'field', userId: 'field', displayName: 'Field', via: 'live' }, now: new Date(now).toISOString(), expectedRevision: 1, idempotencyKey: 'review' };
const jpeg = Buffer.from([255,216,255,224,0,2,255,217]);
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
async function fixture(evidence = new MemoryEvidenceStore() as Parameters<typeof createApp>[0]['evidence']) {
  const seed = createSeed(); const order = seed.orders[0]!;
  order.reservation = { sku: 'SK-12', qty: 1, state: 'reserved', proposedBy: 'field', proposedAt: ctx.now, proposedRevision: 1, reservedRevision: 1 };
  seed.inventory['SK-12']!.reserved = 1;
  const repo = new MemoryRepo(seed);
  const app = await createApp({ config, repo, evidence, now: () => now, log: () => undefined, verifier: async () => ({ email: config.agentSaEmail, email_verified: true, sub: 'synthetic-supervisor' }) }); apps.push(app);
  const headers = { authorization: `Bearer ${issueSession({ role: 'field', displayName: 'Field', crewCode: config.crewCode }, config, now)}` };
  const upload = async (id = 'WO-1042') => (await app.inject({ method: 'POST', url: `/api/orders/${id}/evidence`, headers: { ...headers, 'content-type': 'image/jpeg' }, payload: jpeg })).json() as { uri: string; url: string };
  const send = (uri: string, key = uri) => app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers, payload: { command: 'attach_evidence', args: { kind: 'completion_photo', uri }, expectedRevision: 1, idempotencyKey: key } });
  return { app, repo, evidence: evidence!, headers, upload, send };
}
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

it('W3: forwarded client IPs have independent session rate limits', async () => {
  const { app } = await fixture();
  const request = (ip: string) => app.inject({ method: 'POST', url: '/api/session', headers: { 'x-forwarded-for': ip }, payload: { role: 'field', displayName: 'Worker', crewCode: config.crewCode } });
  for (let i = 0; i < 10; i++) expect((await request('192.0.2.1')).statusCode).toBe(200);
  expect((await request('192.0.2.1')).statusCode).toBe(429);
  expect((await request('192.0.2.2')).statusCode).toBe(200);
});

it('W3: server accepts 200 character forwarded identity and rejects 201', async () => {
  const { app } = await fixture();
  for (const size of [200, 201]) {
    const response = await app.inject({ method: 'POST', url: '/api/agent/orders/WO-1042/commands', headers: { authorization: 'Bearer synthetic', 'x-parallax-user': 'u'.repeat(size) }, payload: { command: 'change_expected_asset', args: { asset: 'B-21', reason: 'correction' }, expectedRevision: 1, idempotencyKey: `identity-${size}` } });
    expect(response.statusCode).toBe(size === 200 ? 200 : 401);
    if (size === 200) expect(response.json().order.audit.at(-1).actor.userId).toBe('u'.repeat(200));
  }
});

it('W3: web rejects fabricated and cross-order evidence with audited idempotent rejections and no state change', async () => {
  const { repo, upload, send } = await fixture(); const foreign = await upload('WO-1043'); const own = await upload();
  for (const uri of ['https://arbitrary.example.test/photo.jpg', '/api/evidence/fabricated', foreign.uri]) {
    const before = (await repo.getOrder('WO-1042'))!;
    const response = await send(uri); expect(response.statusCode).toBe(200); const body = response.json();
    expect(body.result).toMatchObject({ ok: false, code: 'EVIDENCE_UNKNOWN' });
    expect(body.order).toEqual({ ...before, audit: body.order.audit }); expect(body.order.audit).toHaveLength(before.audit.length + 1);
    expect(body.order.audit.at(-1)).toMatchObject({ command: 'attach_evidence', ok: false, code: 'EVIDENCE_UNKNOWN', revisionBefore: 1, revisionAfter: 1 });
    expect((await send(uri)).json()).toEqual(body);
  }
  expect((await send(own.uri)).json().result.ok).toBe(true);
});

it('W3: exported Live executor fails closed without provenance and accepts evidence from its configured store', async () => {
  const { repo, evidence, upload } = await fixture(); const own = await upload();
  configureCommands(repo);
  const rejected = await executeCommand('WO-1042', 'attach_evidence', { kind: 'completion_photo', uri: 'gs://fabricated/photo' }, ctx);
  expect(rejected.result).toMatchObject({ ok: false, code: 'EVIDENCE_UNKNOWN' }); expect(rejected.order.audit.at(-1)?.actor.via).toBe('live');
  configureCommands(repo, undefined, evidence);
  const accepted = await executeCommand('WO-1042', 'attach_evidence', { kind: 'completion_photo', uri: own.uri }, { ...ctx, idempotencyKey: 'live-upload' });
  expect(accepted.result.ok).toBe(true); expect(accepted.order.evidence.completionPhoto?.uri).toBe(own.uri);
});

it('W3: authenticated agent evidence viewing returns memory URLs for both kinds', async () => {
  const { app, upload, repo } = await fixture(); const { uri } = await upload();
  await repo.execute('WO-1042', { command: 'attach_evidence', args: { kind: 'completion_photo', uri } }, ctx);
  await repo.execute('WO-1042', { command: 'attach_evidence', args: { kind: 'part_tag', uri, read: 'SK-12' } }, { ...ctx, idempotencyKey: 'tag' });
  for (const kind of ['completion_photo', 'part_tag']) {
    const url = `/api/agent/orders/WO-1042/evidence/${kind}`;
    expect((await app.inject(url)).statusCode).toBe(401);
    const response = await app.inject({ url, headers: { authorization: 'Bearer synthetic' } });
    expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ url: uri });
  }
  for (const [id, kind, status] of [['WO-1042', 'invalid', 400], ['WO-1043', 'part_tag', 404], ['WO-9999', 'part_tag', 404]]) {
    expect((await app.inject({ url: `/api/agent/orders/${id}/evidence/${kind}`, headers: { authorization: 'Bearer synthetic' } })).statusCode).toBe(status);
  }
});

it('W3: agent Cloud evidence viewing renews a 15 minute URL without signing arbitrary URIs', async () => {
  const save = vi.fn(async () => undefined); const getSignedUrl = vi.fn(async () => ['https://storage.example.test/signed']);
  const file = vi.fn(() => ({ save, getSignedUrl })); const bucket = vi.fn(() => ({ file }));
  const evidence = new CloudEvidenceStore('synthetic-bucket', { bucket } as unknown as ConstructorParameters<typeof CloudEvidenceStore>[1]);
  const { app, repo, upload } = await fixture(evidence); const { uri } = await upload();
  await repo.execute('WO-1042', { command: 'attach_evidence', args: { kind: 'completion_photo', uri } }, ctx);
  getSignedUrl.mockClear();
  const url = '/api/agent/orders/WO-1042/evidence/completion_photo';
  const response = await app.inject({ url, headers: { authorization: 'Bearer synthetic' } });
  expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ url: 'https://storage.example.test/signed' });
  expect(getSignedUrl).toHaveBeenCalledExactlyOnceWith({ version: 'v4', action: 'read', expires: now + 900000 });
  await repo.execute('WO-1042', { command: 'attach_evidence', args: { kind: 'completion_photo', uri: 'gs://foreign/object' } }, { ...ctx, idempotencyKey: 'forged-read' });
  getSignedUrl.mockClear(); expect((await app.inject({ url, headers: { authorization: 'Bearer synthetic' } })).statusCode).toBe(404);
  expect(getSignedUrl).not.toHaveBeenCalled();
});

it('second ear: voice_check is audited as HEARD_MISMATCH, never changes the order, and HTTP clients cannot send it', async () => {
  const { app, repo, headers } = await fixture();
  const before = structuredClone(await repo.getOrder('WO-1042'));
  const ex = await executeCommand('WO-1042', 'voice_check', { tool: 'read_back_sku', proposed: 'SK-12', heard: ['SK-21'] }, { ...ctx, actor: { ...ctx.actor, role: 'stores' }, idempotencyKey: 'heard-1', expectedRevision: 99 });
  expect(ex.result).toMatchObject({ ok: false, code: 'HEARD_MISMATCH' });
  expect(ex.order.revision).toBe(before!.revision);
  expect(ex.order.reservation).toEqual(before!.reservation);
  expect(ex.order.audit.at(-1)).toMatchObject({ command: 'voice_check', ok: false, code: 'HEARD_MISMATCH' });
  const http = await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers, payload: { command: 'voice_check', args: { tool: 'x', proposed: 'B-12', heard: [] }, expectedRevision: 1, idempotencyKey: 'h' } });
  expect(http.statusCode).toBe(400);
});
