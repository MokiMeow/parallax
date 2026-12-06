import { afterEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { GoogleGenAI, LiveServerMessage, Session } from '@google/genai';
import { createSeed } from '@parallax/core';
import { createApp } from '../src/app.js';
import { OrderBus } from '../src/bus.js';
import { createCommandExecutor } from '../src/commands.js';
import { readConfig } from '../src/config.js';
import { MemoryEvidenceStore } from '../src/evidence.js';
import { attachLiveRelay } from '../src/live/relay.js';
import { LiveStats } from '../src/proof.js';
import { MemoryRepo } from '../src/repo.js';
import type { TagReader } from '../src/vision.js';

vi.mock('@google/genai', async importOriginal => {
  const real = await importOriginal<typeof import('@google/genai')>();
  return { ...real, GoogleGenAI: vi.fn(function () { throw new Error('Real model clients forbidden'); }) };
});

interface Event { t: string; [key: string]: unknown }
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
const jpeg = Buffer.from([255, 216, 255, 224, 0, 2, 255, 217]);
async function fixture(reader: TagReader = { readTag: async () => ({ ids: ['SK-12'], raw: '' }) }) {
  const seed = createSeed(); const order = seed.orders[0]!;
  order.reservation = { sku: 'SK-12', qty: 1, state: 'reserved', proposedBy: 'field', proposedAt: new Date().toISOString(), proposedRevision: 1, reservedRevision: 1 };
  seed.inventory['SK-12']!.reserved = 1;
  const repo = new MemoryRepo(seed); const bus = new OrderBus(); const stats = new LiveStats();
  const evidence = new MemoryEvidenceStore(); const put = vi.spyOn(evidence, 'put');
  const execute = createCommandExecutor(repo, bus, () => undefined, evidence);
  const callbacks: ((m: LiveServerMessage) => void)[] = [];
  const sendToolResponse = vi.fn(); const sendRealtimeInput = vi.fn(); const close = vi.fn();
  const session = { sendToolResponse, sendRealtimeInput, close, sendClientContent: vi.fn() } as unknown as Session;
  const ai = { models: { generateContent: vi.fn(() => { throw new Error('Unexpected model call'); }) }, live: {
    connect: vi.fn(async (options: { callbacks: { onmessage: (m: LiveServerMessage) => void } }) => { callbacks.push(options.callbacks.onmessage); return session; }),
  } } as unknown as GoogleGenAI;
  const app = await createApp({ repo, config: readConfig({}), bus, execute, evidence, stats, log: () => undefined }); apps.push(app);
  const relay = attachLiveRelay(app.server, { repo, bus, execute, evidence, stats, tagReader: reader, ai,
    config: { backend: 'off', model: 'fake-live', location: 'local' }, log: () => undefined,
    verify: () => ({ role: 'field', userId: 'f', displayName: 'Field', via: 'web' }),
  });
  app.addHook('preClose', async () => relay.close());
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address(); if (!address || typeof address === 'string') throw new Error('No local port');
  const connect = async () => {
    const events: Event[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/live?order=WO-1042&token=fake`);
    ws.on('message', (data, binary) => { if (!binary) events.push(JSON.parse(String(data)) as Event); });
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    await vi.waitFor(() => expect(events.some(e => e.t === 'ready')).toBe(true), { interval: 5 });
    const callback = callbacks.at(-1)!;
    const emit = async (message: Partial<LiveServerMessage>) => { callback({ text: undefined, data: undefined, ...message }); await Promise.resolve(); };
    const frame = async (image = jpeg) => {
      const before = sendRealtimeInput.mock.calls.length;
      ws.send(JSON.stringify({ t: 'frame', jpeg: image.toString('base64') }));
      await vi.waitFor(() => expect(sendRealtimeInput.mock.calls.length).toBeGreaterThan(before), { interval: 5 });
    };
    const call = async (name: string, args: Record<string, unknown>, id = `call-${sendToolResponse.mock.calls.length}`) => {
      const before = sendToolResponse.mock.calls.length;
      callback({ text: undefined, data: undefined, toolCall: { functionCalls: [{ name, args, id }] } });
      await vi.waitFor(() => expect(sendToolResponse.mock.calls.length).toBe(before + 1), { interval: 5 });
      return sendToolResponse.mock.calls.at(-1)![0].functionResponses[0].response as Record<string, unknown>;
    };
    return { ws, events, emit, frame, call };
  };
  return { app, repo, stats, evidence, put, connect, relay, reader, sendRealtimeInput, close, ...await connect() };
}
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); vi.restoreAllMocks(); });

it('blocks a camera disagreement before image storage or attachment and audits CAMERA_MISMATCH', async () => {
  const readTag = vi.fn(async () => ({ ids: ['SK-21'], raw: 'not logged' }));
  const f = await fixture({ readTag }); await f.frame();
  const before = (await f.repo.getOrder('WO-1042'))!;
  const result = await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' });
  expect(result).toMatchObject({ ok: false, code: 'CAMERA_MISMATCH', vision: 'disagrees' });
  expect(readTag).toHaveBeenCalledExactlyOnceWith(jpeg, 'SK'); expect(f.put).not.toHaveBeenCalled();
  const order = (await f.repo.getOrder('WO-1042'))!;
  expect(order).toEqual({ ...before, audit: order.audit }); expect(order.audit).toHaveLength(1);
  expect(order.audit[0]).toMatchObject({ command: 'voice_check', code: 'CAMERA_MISMATCH', args: { source: 'camera', proposed: 'SK-12', heard: ['SK-21'] } });
  await vi.waitFor(() => expect(f.events).toContainEqual(expect.objectContaining({ t: 'vision', ids: ['SK-21'], status: 'disagrees', ms: expect.any(Number) })), { interval: 5 });
  expect(f.stats.snapshot().camera).toEqual({ agrees: 0, disagrees: 1 });
});

it('attaches an agreeing tag and includes independent camera IDs in the client tool event', async () => {
  const f = await fixture(); await f.frame();
  expect(await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'sk 12' })).toMatchObject({ ok: true, vision: 'agrees' });
  expect((await f.repo.getOrder('WO-1042'))!.evidence.partTag).toMatchObject({ read: 'SK-12', matches: true });
  await vi.waitFor(() => expect(f.events).toContainEqual(expect.objectContaining({ t: 'tool', camera: { ids: ['SK-12'] }, vision: 'agrees' })), { interval: 5 });
  expect(f.stats.snapshot().camera.agrees).toBe(1);
});

it.each(['unreadable', 'unavailable', 'error'] as const)('continues attaching when vision is %s and reports its status', async mode => {
  const readTag = vi.fn(async () => { if (mode === 'error') throw new Error('private error'); return mode === 'unreadable' ? { ids: [], raw: '' } : undefined; });
  const f = await fixture({ readTag }); await f.frame();
  expect(await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' })).toMatchObject({ ok: true, vision: mode === 'unreadable' ? 'unreadable' : 'unavailable' });
  expect(f.put).toHaveBeenCalledOnce(); expect(f.stats.snapshot().camera).toEqual({ agrees: 0, disagrees: 0 });
});

it('blocks mixed tags even if one of the visible IDs agrees with the proposal', async () => {
  const f = await fixture({ readTag: async () => ({ ids: ['SK-12', 'SK-21'], raw: '' }) }); await f.frame();
  expect((await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' })).code).toBe('CAMERA_MISMATCH');
  expect(f.put).not.toHaveBeenCalled();
});

it('uses the same captured frame for the independent read and storage if a newer frame arrives', async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const readTag = vi.fn(async () => { await gate; return { ids: ['SK-12'], raw: '' }; });
  const f = await fixture({ readTag }); await f.frame();
  const pending = f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' });
  await vi.waitFor(() => expect(readTag).toHaveBeenCalledOnce(), { interval: 5 });
  await f.frame(Buffer.from('newer synthetic frame')); release(); await pending;
  expect(f.put).toHaveBeenCalledWith('WO-1042', jpeg, expect.any(Number));
});

it('caps vision at 30 calls in each session, reports unavailable after the cap and resets for a new session', async () => {
  const readTag = vi.fn(async () => ({ ids: ['SK-12'], raw: '' })); const f = await fixture({ readTag }); await f.frame();
  for (let i = 0; i < 31; i++) {
    expect(await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' })).toMatchObject({ ok: true, vision: i < 30 ? 'agrees' : 'unavailable' });
  }
  expect(readTag).toHaveBeenCalledTimes(30);
  const second = await f.connect(); await second.frame(); await second.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' });
  expect(readTag).toHaveBeenCalledTimes(31); expect(f.stats.snapshot().sessions).toBe(2); expect(f.relay.sessions()).toBe(2);
});

it('does not read a completion photo, missing frame, or unknown tool', async () => {
  const readTag = vi.fn(async () => ({ ids: ['SK-21'], raw: '' })); const f = await fixture({ readTag });
  expect((await f.call('capture_evidence', { kind: 'part_tag', part_tag_read: 'SK-12' })).code).toBe('NO_FRAME');
  await f.frame(); expect((await f.call('capture_evidence', { kind: 'completion_photo' })).ok).toBe(true);
  expect((await f.call('approve_closure', {})).code).toBe('UNKNOWN_TOOL'); expect(readTag).not.toHaveBeenCalled();
});

it('records second-ear outcomes, interruptions, first reply and action latency through command commit', async () => {
  const f = await fixture();
  let time = 100; vi.spyOn(performance, 'now').mockImplementation(() => time);
  const pcm = Buffer.alloc(320); for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(1000, i);
  f.ws.send(pcm);
  await vi.waitFor(() => expect(f.sendRealtimeInput).toHaveBeenCalled(), { interval: 5 });
  time = 120;
  await f.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AA==' } }, { inlineData: { data: 'AA==' } }] }, interrupted: true } });
  // Evidence storage finishes later than the tool proposal. Action time includes that work.
  await f.frame();
  f.put.mockImplementation(async (...args) => { time = 175; return MemoryEvidenceStore.prototype.put.call(f.evidence, ...args); });
  await f.call('capture_evidence', { kind: 'completion_photo' });
  time = 200;
  await f.emit({ serverContent: { inputTranscription: { text: 'B-12' } } });
  expect((await f.call('report_observation', { asset_tag: 'B-12', seen_on_camera: false })).ok).toBe(true);
  await f.emit({ serverContent: { inputTranscription: { text: ' B-21' } } });
  expect((await f.call('confirm_asset', { asset_tag: 'B-12' })).code).toBe('HEARD_MISMATCH');
  await f.emit({ serverContent: { turnComplete: true } });
  await f.call('request_spare', { sku: 'SK-12' });
  expect(f.stats.snapshot()).toMatchObject({ replyMs: { p50: 20, n: 1 }, actionMs: { p50: 75, p95: 100, n: 2 }, heard: { agrees: 1, disagrees: 1, no_id: 1 }, interruptions: 1, sessions: 1 });
  const proof = (await f.app.inject('/api/proof')).json(); expect(proof.live).toEqual(f.stats.snapshot());
  expect(JSON.stringify(proof)).not.toContain('transcript');
});

it('treats a "confirm" of a different tag than the person read as a corrected reading, never as a confirmation', async () => {
  const f = await fixture();
  await f.emit({ serverContent: { inputTranscription: { text: 'Tag says B-21.' } } });
  expect((await f.call('report_observation', { asset_tag: 'B-21', seen_on_camera: false })).ok).toBe(true);
  await f.emit({ serverContent: { turnComplete: true } });
  // Takes 3, 7, 9 and 10 of the demo film: Gemini proposed confirm_asset for a spoken correction.
  await f.emit({ serverContent: { inputTranscription: { text: 'Sorry, I read it wrong. Tag says B-12.' } } });
  expect(await f.call('confirm_asset', { asset_tag: 'B-12' })).toMatchObject({ ok: true });
  const order = (await f.repo.getOrder('WO-1042'))!;
  expect(order.observations.field?.asset).toBe('B-12');
  expect(order.confirmations.field).toBeUndefined();
  expect(order.audit.at(-1)).toMatchObject({ command: 'observe', ok: true, args: { asset: 'B-12' } });
  await vi.waitFor(() => expect(f.events).toContainEqual(expect.objectContaining({ t: 'tool', name: 'report_observation' })), { interval: 5 });
});

it('still runs an explicit confirm of the tag the person already read through the confirm rule', async () => {
  const f = await fixture();
  await f.emit({ serverContent: { inputTranscription: { text: 'I am at B-12.' } } });
  expect((await f.call('report_observation', { asset_tag: 'B-12', seen_on_camera: false })).ok).toBe(true);
  await f.emit({ serverContent: { turnComplete: true } });
  await f.emit({ serverContent: { inputTranscription: { text: 'Haan, B-12 confirm.' } } });
  const r = await f.call('confirm_asset', { asset_tag: 'B-12' });
  const order = (await f.repo.getOrder('WO-1042'))!;
  expect(order.audit.at(-1)).toMatchObject({ command: 'confirm' });
  expect(order.observations.field?.asset).toBe('B-12');
  // The checker has not read the tag yet, so the rule refuses: rerouting never bypasses the two-person check.
  expect(r).toMatchObject({ ok: false, code: 'ASSET_MISMATCH' });
});
