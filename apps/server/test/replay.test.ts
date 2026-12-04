import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { issueSession } from '../src/auth.js';
import { readConfig } from '../src/config.js';
import { MemoryRepo } from '../src/repo.js';

const config = readConfig({ SESSION_SECRET: 'unit-test-secret-not-a-credential', CREW_CODE: 'synthetic-crew', ADMIN_KEY: 'synthetic-admin', SERVICE_URL: 'https://service.example.test', AGENT_SA_EMAIL: 'agent@example.test' });
const now = Date.UTC(2026, 11, 4);
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

describe('replay and report endpoints', () => {
  it('re-derives the stored order and lists blocked commands', async () => {
    const app = await createApp({ config, repo: new MemoryRepo(), now: () => now, log: () => undefined, staticRoot: '/nonexistent' }); apps.push(app);
    const auth = (role: 'field' | 'checker') => ({ authorization: `Bearer ${issueSession({ role, displayName: role, crewCode: config.crewCode }, config, now)}` });
    const send = async (role: 'field' | 'checker', command: string, args: Record<string, unknown>, rev: number) =>
      (await app.inject({ method: 'POST', url: '/api/orders/WO-1042/commands', headers: auth(role), payload: { command, args, expectedRevision: rev, idempotencyKey: crypto.randomUUID() } })).json<{ order: { revision: number } }>();
    let o = await send('field', 'observe', { asset: 'B-12', source: 'scan' }, 1);
    o = await send('checker', 'observe', { asset: 'B-21', source: 'scan' }, o.order.revision);
    o = await send('checker', 'observe', { asset: 'B-12', source: 'scan' }, o.order.revision);
    o = await send('field', 'confirm', { asset: 'B-12' }, o.order.revision);
    o = await send('checker', 'confirm', { asset: 'B-12' }, o.order.revision);
    await send('field', 'propose_spare', { sku: 'SK-21' }, o.order.revision);

    const raw = await app.inject({ method: 'GET', url: '/api/orders/WO-1042/replay' });
    const replay = raw.json<{ matches: boolean; frames: { ok: boolean; code: string; state: { revision: number } }[] }>();
    expect(replay.matches).toBe(true);
    expect(replay.frames).toHaveLength(6);
    expect(replay.frames.at(-1)).toMatchObject({ ok: false, code: 'WRONG_SPARE' });
    expect((await app.inject({ method: 'GET', url: '/api/orders/WO-9999/replay' })).statusCode).toBe(404);

    const report = (await app.inject({ method: 'GET', url: '/api/report' })).json<{ total: number; byCode: Record<string, number> }>();
    expect(report.byCode.WRONG_SPARE).toBe(1);
    expect(report.total).toBeGreaterThanOrEqual(1);
  });
});
