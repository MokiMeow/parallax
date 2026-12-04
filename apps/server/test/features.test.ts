import { afterEach, describe, expect, it, vi } from 'vitest';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSeed, type Context } from '@parallax/core';
import type { GoogleGenAI } from '@google/genai';
import { createApp, type AppOptions } from '../src/app.js';
import { isLoopback, localAgentActor } from '../src/auth.js';
import { readConfig } from '../src/config.js';
import { MemoryEvidenceStore } from '../src/evidence.js';
import { createHandoverService, createSummaryGenerator, handoverFacts, summaryIsGrounded } from '../src/handover.js';
import { readLiveConfig } from '../src/live/relay.js';
import { createModelClient, type ModelClient } from '../src/model.js';
import { benchmarkProof, LiveStats } from '../src/proof.js';
import { MemoryRepo } from '../src/repo.js';
import { createTagReader } from '../src/vision.js';

vi.mock('node:crypto', async importOriginal => {
  const real = await importOriginal<typeof import('node:crypto')>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});
// Any accidental construction of a real model client fails before a network call.
vi.mock('@google/genai', async importOriginal => {
  const real = await importOriginal<typeof import('@google/genai')>();
  return { ...real, GoogleGenAI: vi.fn(function () { throw new Error('Real model clients forbidden in tests'); }) };
});

const config = readConfig({ SESSION_SECRET: 'synthetic-test-secret', CREW_CODE: 'crew' });
const devToken = 'synthetic-local-supervisor-token';
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
async function fixture(extra: Partial<AppOptions> = {}) {
  const repo = extra.repo ?? new MemoryRepo();
  const log = vi.fn();
  const app = await createApp({ config, repo, log, ...extra }); apps.push(app);
  return { app, repo, log };
}
function fakeModel(text: string) {
  const generateContent = vi.fn(async () => ({ text }));
  return { client: { models: { generateContent } } as unknown as ModelClient, generateContent };
}
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('independent camera reader', () => {
  it.each([
    ['SK', ['sk 12', 'es kay two one', 'SK-12'], ['SK-12', 'SK-21']],
    ['asset', ['bee one two', 'c31', 'B-12'], ['B-12', 'C-31']],
    ['SK', [], []],
  ] as const)('normalises %s IDs through heard helpers', async (kind, ids, expected) => {
    const raw = JSON.stringify({ ids }); const { client, generateContent } = fakeModel(raw);
    const jpeg = Buffer.from('synthetic-image');
    expect(await createTagReader(client, 'fake-vision-model').readTag(jpeg, kind)).toEqual({ ids: expected, raw });
    expect(generateContent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'fake-vision-model',
      contents: [{ role: 'user', parts: [expect.objectContaining({ text: expect.any(String) }), { inlineData: { data: jpeg.toString('base64'), mimeType: 'image/jpeg' } }] }],
      config: expect.objectContaining({ responseMimeType: 'application/json', responseJsonSchema: expect.objectContaining({ required: ['ids'] }) }),
    }));
  });
  it.each(['not JSON', '{"ids":"SK-12"}', '{"ids":[12]}', '{"ids":[],"unexpected":true}'])('malformed output becomes unavailable: %s', async raw => {
    expect(await createTagReader(fakeModel(raw).client).readTag(Buffer.alloc(0), 'SK')).toBeUndefined();
  });
  it('is unavailable without configuration and on transport errors', async () => {
    expect(await createTagReader().readTag(Buffer.alloc(0), 'SK')).toBeUndefined();
    const { client, generateContent } = fakeModel(''); generateContent.mockRejectedValue(new Error('transport'));
    expect(await createTagReader(client).readTag(Buffer.alloc(0), 'SK')).toBeUndefined();
  });
  it('times out at six seconds (one fallback fits) and aborts a stalled transport', async () => {
    vi.useFakeTimers();
    const { client, generateContent } = fakeModel('');
    generateContent.mockImplementation(() => new Promise(() => undefined));
    const pending = createTagReader(client).readTag(Buffer.alloc(0), 'SK');
    await vi.advanceTimersByTimeAsync(6000);
    expect(await pending).toBeUndefined();
    const call = vi.mocked(client.models.generateContent).mock.calls[0]![0];
    expect(call.model).toBe('gemini-3.8-flash');
    expect(call.config!.abortSignal!.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('honours an explicitly disabled backend without model construction', () => {
    const disabled = readLiveConfig({ LIVE_BACKEND: 'off', GEMINI_API_KEY: 'synthetic-not-used' });
    expect(createModelClient(disabled)).toBeUndefined();
    expect(readLiveConfig({}).backend).toBe('off');
  });
});

describe('handover notes', () => {
  it('builds compact facts with verified assets, holds, receipts and block counts', async () => {
    const seed = createSeed(); const repo = new MemoryRepo(seed);
    const ctx: Context = { actor: { role: 'field', userId: 'f', displayName: 'f', via: 'live' }, expectedRevision: 1, now: new Date().toISOString(), idempotencyKey: 'block' };
    await repo.execute('WO-1042', { command: 'voice_check', args: { tool: 'x', proposed: 'B-12', heard: ['B-21'] } }, ctx);
    const facts = handoverFacts(await repo.listOrders());
    expect(facts.find(o => o.id === 'WO-1042')).toMatchObject({ verifiedAsset: null, blocks: { HEARD_MISMATCH: 1 } });
    expect(facts.find(o => o.id === 'WO-1043')).toMatchObject({ verifiedAsset: 'C-31', part: { approved: 'SK-31' } });
    expect(facts.find(o => o.id === 'WO-1038')?.closureReceipt).toBeTruthy();
    expect(JSON.stringify(facts)).not.toMatch(/displayName|userId|transcript|sessionSecret/);
  });
  it('returns deterministic English and Hindi templates when no backend is configured', async () => {
    const { app } = await fixture({ now: () => 1000 });
    for (const lang of ['en', 'hi']) {
      const response = await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ lang, model: 'template', generatedAt: '1970-01-01T00:00:01.000Z', sourceRevision: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(response.json().text).toContain('WO-1042');
      if (lang === 'hi') expect(response.json().text).toContain('स्थिति');
    }
  });
  it('caches by facts and language, including simultaneous requests; new facts invalidate it', async () => {
    const generate = vi.fn(async () => 'WO-1042 is awaiting verification for B-12 and SK-12.');
    const { app, repo } = await fixture({ summary: { model: 'fake-summary', generate } });
    const post = (lang = 'en') => app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang } });
    const [a, b] = await Promise.all([post(), post()]);
    expect(a.json()).toEqual(b.json()); expect(a.json().model).toBe('fake-summary'); expect(generate).toHaveBeenCalledOnce();
    await post('hi'); expect(generate).toHaveBeenCalledTimes(2);
    await repo.execute('WO-1042', { command: 'hold', args: { reason: 'pause' } }, { actor: { role: 'field', userId: 'f', displayName: 'f', via: 'web' }, now: new Date().toISOString(), idempotencyKey: 'h', expectedRevision: 1 });
    const changed = await post(); expect(generate).toHaveBeenCalledTimes(3); expect(changed.json().sourceRevision).not.toBe(a.json().sourceRevision);
  });
  it.each(['WO-9999 is closed.', 'B-99 verified.', 'SK-99 installed.', 'Z-12 is ready.', 'WO-10420 held.', 'SK99 installed.', 'WO 9999 closed.', 'B\u201199 verified.', 'SK-९९ installed.', '', 'word '.repeat(131)])('rejects ungrounded or oversized model output: %s', async text => {
    const generate = vi.fn(async () => text);
    const { app, log } = await fixture({ summary: { model: 'fake', generate } });
    const response = await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } });
    expect(response.json().model).toBe('template'); expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'handover_fallback', reason: 'invalid_summary' }));
    expect(JSON.stringify(log.mock.calls)).not.toContain(text || 'never-this');
  });
  it('falls back safely on exceptions and empty work orders', async () => {
    const log = vi.fn(); const service = createHandoverService({ model: 'fake', generate: async () => { throw new Error('private error'); } }, log);
    expect(await service([], 'en')).toMatchObject({ text: 'No work orders in this shift.', model: 'template' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private error');
    expect(summaryIsGrounded('B-12 verified.', [])).toBe(false);
    expect(summaryIsGrounded('Re-check WO 1042, B12, SK-१२.', handoverFacts(createSeed().orders))).toBe(true);
  });
  it('rate limits to six requests per minute and validates the body strictly', async () => {
    const { app } = await fixture();
    for (let i = 0; i < 6; i++) expect((await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } })).statusCode).toBe(429);
    const fresh = (await fixture()).app;
    for (const payload of [{}, { lang: 'fr' }, { lang: 'en', facts: [] }]) expect((await fresh.inject({ method: 'POST', url: '/api/handover/summary', payload })).statusCode).toBe(400);
  });
  it('bounds summary generation and supplies only facts with the chosen model/language', async () => {
    const { client, generateContent } = fakeModel('WO-1042 needs verification.');
    const generator = createSummaryGenerator(client, 'fake-summary'); const facts = handoverFacts(createSeed().orders);
    expect(await generator.generate(facts, 'hi')).toEqual({ text: 'WO-1042 needs verification.', model: 'fake-summary' });
    expect(generateContent).toHaveBeenCalledWith(expect.objectContaining({ model: 'fake-summary', contents: [{ role: 'user', parts: [{ text: JSON.stringify(facts) }] }], config: expect.objectContaining({ systemInstruction: expect.stringContaining('Hindi') }) }));
    vi.useFakeTimers(); generateContent.mockImplementation(() => new Promise(() => undefined));
    const pending = generator.generate(facts, 'en'); await vi.advanceTimersByTimeAsync(15000);
    expect(await pending).toBeUndefined(); expect(vi.getTimerCount()).toBe(0);
  });
  it('falls back to the next model when the first is overloaded, and reports the one that answered', async () => {
    const { client, generateContent } = fakeModel('WO-1042 needs verification.');
    generateContent.mockRejectedValueOnce(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'));
    const facts = handoverFacts(createSeed().orders);
    const r = await createSummaryGenerator(client, 'primary').generate(facts, 'en');
    expect(r).toEqual({ text: 'WO-1042 needs verification.', model: 'gemini-3.5-flash' });
    expect(vi.mocked(client.models.generateContent).mock.calls.map(c => c[0].model)).toEqual(['primary', 'gemini-3.5-flash']);
  });
  it('rejects a note cut off by the token limit', async () => {
    const { client, generateContent } = fakeModel('WO-1042 needs');
    generateContent.mockResolvedValueOnce({ text: 'WO-1042 needs', candidates: [{ finishReason: 'MAX_TOKENS' }] } as never);
    expect(await createSummaryGenerator(client, 'primary').generate(handoverFacts(createSeed().orders), 'en')).toBeUndefined();
  });
  it('does not fall back on errors other than overload', async () => {
    const { client, generateContent } = fakeModel('x');
    generateContent.mockRejectedValueOnce(new Error('400 INVALID_ARGUMENT'));
    expect(await createSummaryGenerator(client, 'primary').generate(handoverFacts(createSeed().orders), 'en')).toBeUndefined();
    expect(generateContent).toHaveBeenCalledOnce();
  });
});

describe('health', () => {
  it('answers /healthz without auth or data', async () => {
    const { app } = await fixture(); const response = await app.inject('/healthz');
    expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ ok: true });
  });
});

describe('proof data', () => {
  it('returns exact benchmark conditions and scenarios without transcripts', async () => {
    const { app } = await fixture(); const response = await app.inject('/api/proof');
    expect(response.statusCode).toBe(200); const body = response.json();
    expect(body.benchmark.sha256).toBe('67fbbcf08f373693d0c57c4fc7a4d33343374e967b66e46248e2928d756bebb3');
    expect(body.benchmark.conditions).toEqual({ quiet: { correct: 19, total: 24, p50: 1110, p95: 2687 }, machinery_10db: { correct: 17, total: 24, p50: 984, p95: 2250 } });
    expect(body.benchmark.scenarios).toHaveLength(4);
    expect(body.benchmark.scenarios.find((s: { scenario: string }) => s.scenario === 'wrong-spare').conditions).toEqual({ quiet: { correct: 1, total: 6 }, machinery_10db: { correct: 1, total: 6 } });
    expect(body.live.replyMs).toEqual({ p50: null, p95: null, n: 0 }); expect(body.tests).toEqual({ note: 'run npm test' });
    expect(response.body).not.toMatch(/transcript|synthetic-test-secret|audio_sha256/);
    expect(benchmarkProof()).toEqual(body.benchmark);
    expect(readFileSync(new URL('../../../docs/evidence/GEMINI_LIVE_EVIDENCE.md', import.meta.url), 'utf8')).toContain(body.benchmark.sha256);
  });
  it('keeps the last 200 latency samples, counts outcomes and returns defensive snapshots', async () => {
    const stats = new LiveStats();
    for (let i = 1; i <= 205; i++) { stats.latency('reply', i); stats.latency('action', 206 - i); }
    for (const invalid of [NaN, Infinity, -1]) stats.latency('reply', invalid);
    stats.hear('agrees'); stats.hear('disagrees'); stats.hear('no_id_heard'); stats.see('agrees'); stats.see('disagrees'); stats.see('unavailable'); stats.interrupt(); stats.session();
    const { app } = await fixture({ stats }); const body = (await app.inject('/api/proof')).json().live;
    expect(body).toEqual({ replyMs: { p50: 105, p95: 195, n: 200 }, actionMs: { p50: 100, p95: 190, n: 200 }, heard: { agrees: 1, disagrees: 1, no_id: 1 }, camera: { agrees: 1, disagrees: 1 }, interruptions: 1, sessions: 1 });
    const snapshot = stats.snapshot(); snapshot.heard.agrees = 100; expect(stats.snapshot().heard.agrees).toBe(1);
  });
});

describe('local supervisor authentication', () => {
  it('rejects short configured tokens', () => { expect(() => readConfig({ AGENT_DEV_TOKEN: 'short' })).toThrow(); });
  it.each(['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1'])('accepts a loopback transport %s as enterprise supervisor', async address => {
    const cfg = { ...config, agentDevToken: devToken }; const verifier = vi.fn(async () => undefined);
    const { app, log } = await fixture({ config: cfg, verifier });
    const response = await app.inject({ url: '/api/agent/orders', remoteAddress: address, headers: { authorization: `Bearer ${devToken}`, 'x-parallax-user': 'operator' } });
    expect(response.statusCode).toBe(200); expect(verifier).not.toHaveBeenCalled();
    expect(localAgentActor(devToken, 'operator', address, cfg)).toMatchObject({ role: 'supervisor', userId: 'operator', via: 'enterprise' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ severity: 'WARNING', event: 'agent_dev_mode' }));
    expect(JSON.stringify(log.mock.calls)).not.toContain(devToken);
  });
  it.each([
    { repo: 'firestore' as const, remoteAddress: '127.0.0.1', token: devToken },
    { repo: 'memory' as const, remoteAddress: '192.0.2.1', token: devToken },
    { repo: 'memory' as const, remoteAddress: '::ffff:192.0.2.1', token: devToken },
    { repo: 'memory' as const, remoteAddress: '127.0.0.1', token: 'wrong' },
  ])('rejects invalid dev authentication: %j', async ({ repo, remoteAddress, token }) => {
    const verifier = vi.fn(async () => undefined);
    const { app } = await fixture({ config: { ...config, repo, agentDevToken: devToken }, evidence: new MemoryEvidenceStore(), verifier });
    expect((await app.inject({ url: '/api/agent/orders', remoteAddress, headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': '127.0.0.1' } })).statusCode).toBe(401);
    expect(verifier).not.toHaveBeenCalled();
  });
  it('uses equal-size digests for wrong-length and correct tokens', () => {
    vi.mocked(timingSafeEqual).mockClear();
    const cfg = { ...config, agentDevToken: devToken };
    expect(localAgentActor('x', undefined, '127.0.0.1', cfg)).toBeUndefined();
    expect(localAgentActor(devToken, undefined, '127.0.0.1', cfg)?.via).toBe('enterprise');
    expect(timingSafeEqual).toHaveBeenCalledTimes(2);
    for (const [a, b] of vi.mocked(timingSafeEqual).mock.calls) { expect(a.byteLength).toBe(32); expect(b.byteLength).toBe(32); }
  });
  it('keeps Google verification available and rejects oversized forwarded identities', async () => {
    const cfg = { ...config, agentDevToken: devToken, serviceUrl: 'https://service.invalid', agentSaEmail: 'synthetic-service.invalid' };
    const verifier = vi.fn(async () => ({ email: cfg.agentSaEmail, email_verified: true, sub: 'sa' }));
    const { app } = await fixture({ config: cfg, verifier });
    expect((await app.inject({ url: '/api/agent/orders', remoteAddress: '192.0.2.1', headers: { authorization: 'Bearer synthetic-google-token' } })).statusCode).toBe(200);
    expect(verifier).toHaveBeenCalledExactlyOnceWith('synthetic-google-token', cfg.serviceUrl);
    expect((await app.inject({ url: '/api/agent/orders', headers: { authorization: `Bearer ${devToken}`, 'x-parallax-user': 'u'.repeat(201) } })).statusCode).toBe(401);
    for (const value of ['0.0.0.0', '::', '127.0.0.999', 'localhost', '127.0.0.1.evil']) expect(isLoopback(value)).toBe(false);
  });
  it('applies dev supervisor commands through the same deterministic command path', async () => {
    const { app } = await fixture({ config: { ...config, agentDevToken: devToken } });
    const response = await app.inject({ method: 'POST', url: '/api/agent/orders/WO-1042/commands', headers: { authorization: `Bearer ${devToken}` }, payload: { command: 'change_expected_asset', args: { asset: 'B-21', reason: 'test correction' }, expectedRevision: 1, idempotencyKey: 'local-correction' } });
    expect(response.statusCode).toBe(200); expect(response.json().result.ok).toBe(true);
    expect(response.json().order.audit.at(-1).actor).toMatchObject({ role: 'supervisor', via: 'enterprise', userId: 'local-supervisor' });
  });
});
