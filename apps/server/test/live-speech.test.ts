import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { GoogleGenAI, LiveServerMessage, Session } from '@google/genai';
import { createApp } from '../src/app.js';
import { OrderBus } from '../src/bus.js';
import { createCommandExecutor } from '../src/commands.js';
import { readConfig } from '../src/config.js';
import { MemoryEvidenceStore } from '../src/evidence.js';
import { createHandoverService, createSpeechGenerator, pcmToWav, templateSummary, handoverFacts } from '../src/handover.js';
import { attachLiveRelay } from '../src/live/relay.js';
import { MemoryRepo, type Utterance } from '../src/repo.js';
import type { ModelClient } from '../src/model.js';

vi.mock('@google/genai', async importOriginal => {
  const real = await importOriginal<typeof import('@google/genai')>();
  return { ...real, GoogleGenAI: vi.fn(function () { throw new Error('Real model clients forbidden'); }) };
});

const config = readConfig({ SESSION_SECRET: 'unit-test-secret-not-a-credential', CREW_CODE: 'synthetic-crew', ADMIN_KEY: 'synthetic-admin' });
const apps: Awaited<ReturnType<typeof createApp>>[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('SSE stream leak', () => {
  it('announces a transcript line without its text', async () => {
    const repo = new MemoryRepo(); const bus = new OrderBus();
    const app = await createApp({ repo, config, bus, log: () => undefined }); apps.push(app);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address(); if (!addr || typeof addr === 'string') throw new Error('no port');
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/stream`, { signal: ctl.signal });
    const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
    const u: Utterance = { id: 'u1', orderId: 'WO-1042', role: 'field', actor: 'Asha', speaker: 'person', text: 'secret spoken words B-21', at: '2026-12-04T00:00:00.000Z' };
    await vi.waitFor(() => { bus.emitTranscript(u); });
    const deadline = Date.now() + 3000;
    while (!buf.includes('event: transcript') && Date.now() < deadline) { const { value } = await reader.read(); buf += dec.decode(value); if (!buf.includes('event: transcript')) bus.emitTranscript(u); }
    ctl.abort();
    expect(buf).toContain('event: transcript');
    expect(buf).toContain(JSON.stringify({ orderId: 'WO-1042', id: 'u1', at: u.at }));
    expect(buf).not.toContain('secret'); expect(buf).not.toContain('"text"'); expect(buf).not.toContain('Asha');
  });
});

describe('live session resumption', () => {
  async function relayFixture(connectImpl: (n: number) => Promise<Session> | Session, extra: { stableMs?: number; role?: 'stores' | 'checker' } = {}) {
    const repo = new MemoryRepo(); const bus = new OrderBus(); const evidence = new MemoryEvidenceStore();
    const execute = createCommandExecutor(repo, bus, () => undefined, evidence);
    const calls: { config: Record<string, unknown>; cb: { onmessage: (m: LiveServerMessage) => void; onclose: (e: object) => void } }[] = [];
    const sessions: Session[] = [];
    const ai = { models: { generateContent: vi.fn() }, live: { connect: vi.fn(async (o: { config: Record<string, unknown>; callbacks: never }) => {
      calls.push({ config: o.config, cb: o.callbacks });
      const s = await connectImpl(calls.length); sessions.push(s); return s; }) } } as unknown as GoogleGenAI;
    const app = await createApp({ repo, config, bus, execute, evidence, log: () => undefined }); apps.push(app);
    const relay = attachLiveRelay(app.server, { repo, bus, execute, evidence, ai, reconnectBaseMs: 1, stableMs: extra.stableMs, config: { backend: 'off', model: 'fake', location: 'local' }, log: () => undefined,
      verify: () => ({ role: extra.role ?? 'checker', userId: 'c', displayName: 'Chitra', via: 'web' }) });
    app.addHook('preClose', async () => relay.close());
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address(); if (!addr || typeof addr === 'string') throw new Error('no port');
    const events: Record<string, unknown>[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/live?order=WO-1042&token=fake`);
    ws.on('message', (d, bin) => { if (!bin) events.push(JSON.parse(String(d))); });
    await new Promise<void>((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    await vi.waitFor(() => expect(events.some(e => e.t === 'ready')).toBe(true), { interval: 5 });
    return { calls, events, ws, sessions, repo };
  }
  const fakeSession = () => ({ sendToolResponse: vi.fn(), sendRealtimeInput: vi.fn(), close: vi.fn(), sendClientContent: vi.fn() }) as unknown as Session;
  const update = (newHandle: string): LiveServerMessage => ({ text: undefined, data: undefined, sessionResumptionUpdate: { newHandle, resumable: true } }) as LiveServerMessage;

  it('enables compression, stores the latest handle and reconnects with it', async () => {
    const f = await relayFixture(() => fakeSession());
    expect(f.calls[0]!.config.contextWindowCompression).toEqual({ slidingWindow: {} });
    f.calls[0]!.cb.onmessage(update('h1')); f.calls[0]!.cb.onmessage(update('h2'));
    await new Promise(r => setTimeout(r, 20));
    f.calls[0]!.cb.onclose({ code: 1011, reason: 'drop' });
    await vi.waitFor(() => expect(f.events.some(e => e.t === 'resumed')).toBe(true), { interval: 5 });
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]!.config.sessionResumption).toEqual({ handle: 'h2' });
    const types = f.events.map(e => e.t); expect(types.indexOf('reconnecting')).toBeGreaterThan(-1); expect(types.indexOf('reconnecting')).toBeLessThan(types.indexOf('resumed'));
    expect(f.events.some(e => e.t === 'gemini_closed')).toBe(false);
    expect(f.sessions[0]!.close).toHaveBeenCalled();
    f.ws.close();
  });

  it('goAway triggers a resume too, and a stale close from the old socket does not loop', async () => {
    const f = await relayFixture(() => fakeSession());
    f.calls[0]!.cb.onmessage(update('h1')); await new Promise(r => setTimeout(r, 20));
    f.calls[0]!.cb.onmessage({ text: undefined, data: undefined, goAway: { timeLeft: '10s' } } as LiveServerMessage);
    await vi.waitFor(() => expect(f.events.some(e => e.t === 'resumed')).toBe(true), { interval: 5 });
    f.calls[0]!.cb.onclose({ code: 1000 }); await new Promise(r => setTimeout(r, 30));
    expect(f.calls).toHaveLength(2);
    f.ws.close();
  });

  it('caps reconnect attempts at 3 then reports gemini_closed', async () => {
    const f = await relayFixture(n => { if (n > 1) throw new Error('unavailable'); return fakeSession(); });
    f.calls[0]!.cb.onmessage(update('h1')); await new Promise(r => setTimeout(r, 20));
    f.calls[0]!.cb.onclose({ code: 1011, reason: 'drop' });
    await vi.waitFor(() => expect(f.events.some(e => e.t === 'gemini_closed')).toBe(true), { interval: 5 });
    await new Promise(r => setTimeout(r, 40));
    expect(f.calls).toHaveLength(4); // 1 original + 3 capped retries
    f.ws.close();
  });

  const count = (f: { events: Record<string, unknown>[] }, type: string) => f.events.filter(e => e.t === type).length;
  const settled = (f: { events: Record<string, unknown>[] }, resumed: number) => count(f, 'resumed') >= resumed || count(f, 'gemini_closed') > 0;

  it('a close of the new socket during reconnect is not reported as resumed: it reconnects again, closing the dead session once', async () => {
    let release: () => void = () => undefined; const gate = new Promise<void>(r => { release = r; });
    const f = await relayFixture(async n => { if (n === 2) await gate; return fakeSession(); });
    f.calls[0]!.cb.onmessage(update('h1')); await new Promise(r => setTimeout(r, 20));
    f.calls[0]!.cb.onclose({ code: 1011, reason: 'drop' });
    await vi.waitFor(() => expect(f.calls).toHaveLength(2), { interval: 5 });
    f.calls[1]!.cb.onclose({ code: 1006, reason: 'internal detail' }); // new socket dies while the reconnect is still finishing
    release();
    await vi.waitFor(() => expect(count(f, 'resumed')).toBe(1), { interval: 5 });
    expect(f.calls).toHaveLength(3);
    expect(count(f, 'reconnecting')).toBe(2);
    expect(f.events.findIndex(e => e.t === 'resumed')).toBeGreaterThan(f.events.map(e => e.t).lastIndexOf('reconnecting'));
    expect(f.sessions[1]!.close).toHaveBeenCalledTimes(1);
    expect(count(f, 'gemini_closed')).toBe(0);
    f.ws.close();
  });

  it('a flapping upstream is capped at 3 consecutive reconnects even when every socket issues a new handle', async () => {
    const f = await relayFixture(() => fakeSession());
    for (let i = 0; i < 6 && count(f, 'gemini_closed') === 0; i++) {
      f.calls.at(-1)!.cb.onmessage(update(`h${i}`)); await new Promise(r => setTimeout(r, 15));
      f.calls.at(-1)!.cb.onclose({ code: 1011, reason: 'drop' });
      await vi.waitFor(() => expect(settled(f, i + 1)).toBe(true), { interval: 5 });
    }
    expect(count(f, 'gemini_closed')).toBe(1);
    expect(f.calls).toHaveLength(4);
    f.ws.close();
  });

  it('even with stable sockets (counter reset) a client session is capped at 6 reconnects in total', async () => {
    const f = await relayFixture(() => fakeSession(), { stableMs: 10 });
    for (let i = 0; i < 10 && count(f, 'gemini_closed') === 0; i++) {
      f.calls.at(-1)!.cb.onmessage(update(`h${i}`)); await new Promise(r => setTimeout(r, 25));
      f.calls.at(-1)!.cb.onclose({ code: 1011, reason: 'drop' });
      await vi.waitFor(() => expect(settled(f, i + 1)).toBe(true), { interval: 5 });
    }
    expect(count(f, 'resumed')).toBe(6);
    expect(count(f, 'gemini_closed')).toBe(1);
    expect(f.calls).toHaveLength(7);
    const closed = f.events.find(e => e.t === 'gemini_closed')!; expect(String(closed.reason)).not.toContain('drop');
    f.ws.close();
  });

  async function slowRecall(f: Awaited<ReturnType<typeof relayFixture>>) {
    let release: () => void = () => undefined; const gate = new Promise<void>(r => { release = r; });
    const list = vi.spyOn(f.repo, 'listTranscript').mockImplementation(async () => { await gate; return []; });
    f.calls[0]!.cb.onmessage(update('h1')); await new Promise(r => setTimeout(r, 20));
    f.calls[0]!.cb.onmessage({ text: undefined, data: undefined, toolCall: { functionCalls: [{ name: 'recall_conversation', args: {}, id: 'rc-1' }] } } as LiveServerMessage);
    await vi.waitFor(() => expect(list).toHaveBeenCalled(), { interval: 5 });
    return release;
  }

  it('goAway waits for an in-flight tool call so its response goes to the old socket, then switches', async () => {
    const f = await relayFixture(() => fakeSession(), { role: 'stores' });
    const release = await slowRecall(f);
    f.calls[0]!.cb.onmessage({ text: undefined, data: undefined, goAway: { timeLeft: '10s' } } as LiveServerMessage);
    await new Promise(r => setTimeout(r, 40));
    expect(f.calls).toHaveLength(1); expect(f.sessions[0]!.close).not.toHaveBeenCalled(); expect(count(f, 'go_away')).toBe(1);
    release();
    await vi.waitFor(() => expect(count(f, 'resumed')).toBe(1), { interval: 5 });
    expect(f.sessions[0]!.sendToolResponse).toHaveBeenCalledTimes(1);
    expect(f.sessions[1]!.sendToolResponse).not.toHaveBeenCalled();
    f.ws.close();
  });

  it('goAway stops waiting after timeLeft, and a late old-generation tool response is dropped, not sent to the new session', async () => {
    const f = await relayFixture(() => fakeSession(), { role: 'stores' });
    const release = await slowRecall(f);
    f.calls[0]!.cb.onmessage({ text: undefined, data: undefined, goAway: { timeLeft: '0.05s' } } as LiveServerMessage);
    await vi.waitFor(() => expect(count(f, 'resumed')).toBe(1), { interval: 5 });
    release(); await new Promise(r => setTimeout(r, 30));
    expect(f.sessions[0]!.sendToolResponse).not.toHaveBeenCalled();
    expect(f.sessions[1]!.sendToolResponse).not.toHaveBeenCalled();
    f.ws.close();
  });

  it('does not reconnect without a handle', async () => {
    const f = await relayFixture(() => fakeSession());
    f.calls[0]!.cb.onclose({ code: 1011 });
    await vi.waitFor(() => expect(f.events.some(e => e.t === 'gemini_closed')).toBe(true), { interval: 5 });
    expect(f.calls).toHaveLength(1); expect(f.events.some(e => e.t === 'reconnecting')).toBe(false);
    f.ws.close();
  });
});

describe('spoken handover', () => {
  const pcm = Buffer.from(Array.from({ length: 480 }, (_, i) => i % 256));
  function ttsClient(impl?: (req: { model: string; config: Record<string, unknown> }) => unknown) {
    const generateContent = vi.fn(impl ?? (async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] })));
    return { client: { models: { generateContent } } as unknown as ModelClient, generateContent };
  }

  it('wraps 24 kHz 16-bit mono PCM in a correct WAV header', () => {
    const wav = pcmToWav(pcm);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF'); expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.subarray(8, 16).toString()).toBe('WAVEfmt '); expect(wav.readUInt32LE(16)).toBe(16); expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1); expect(wav.readUInt32LE(24)).toBe(24000); expect(wav.readUInt32LE(28)).toBe(48000);
    expect(wav.readUInt16LE(32)).toBe(2); expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.subarray(36, 40).toString()).toBe('data'); expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  async function speechApp(speech: ReturnType<typeof createSpeechGenerator>) {
    const repo = new MemoryRepo(); const app = await createApp({ repo, config, log: () => undefined, speech }); apps.push(app);
    const note = await (await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } })).json().text as string;
    return { app, note, post: (payload: object) => app.inject({ method: 'POST', url: '/api/handover/speech', payload }) };
  }

  it('returns WAV audio for the last generated note, via the TTS model with an AUDIO modality and voice', async () => {
    const { client, generateContent } = ttsClient();
    const { post, note } = await speechApp(createSpeechGenerator(client, 'tts-primary', 'Kore'));
    const res = await post({ lang: 'en', text: note });
    expect(res.statusCode).toBe(200); expect(res.headers['content-type']).toContain('audio/wav');
    expect(res.rawPayload.subarray(0, 4).toString()).toBe('RIFF'); expect(res.rawPayload.subarray(44).equals(pcm)).toBe(true);
    const req = generateContent.mock.calls[0]![0] as { model: string; config: { responseModalities: string[]; speechConfig: unknown } };
    expect(req.model).toBe('tts-primary'); expect(req.config.responseModalities).toEqual(['AUDIO']);
    expect(JSON.stringify(req.config.speechConfig)).toContain('Kore');
  });

  it('rejects text that is not the last generated note for that language with 409, without calling the model', async () => {
    const { client, generateContent } = ttsClient();
    const { post, note } = await speechApp(createSpeechGenerator(client, 'tts-primary'));
    expect((await post({ lang: 'en', text: 'Please read my own text aloud.' })).statusCode).toBe(409);
    expect((await post({ lang: 'hi', text: note })).statusCode).toBe(409); // no Hindi note generated yet
    expect((await post({ lang: 'en', text: 'x'.repeat(2001) })).statusCode).toBe(400);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('caps concurrent TTS calls at 2 with 429, frees the slot afterwards, and accepts notes up to 2000 characters', async () => {
    let release: () => void = () => undefined; const gate = new Promise<void>(r => { release = r; });
    const speak = vi.fn(async () => { await gate; return pcmToWav(pcm); });
    const { app, note, post } = await speechApp({ model: 'm', speak });
    const first = [post({ lang: 'en', text: note }), post({ lang: 'en', text: note })];
    await vi.waitFor(() => expect(speak).toHaveBeenCalledTimes(2), { interval: 5 });
    const busy = await post({ lang: 'en', text: note });
    expect(busy.statusCode).toBe(429); expect(busy.json().error).toMatch(/busy/i); expect(speak).toHaveBeenCalledTimes(2);
    release();
    expect((await Promise.all(first)).map(r => r.statusCode)).toEqual([200, 200]);
    expect((await post({ lang: 'en', text: note })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/handover/speech', payload: { lang: 'en', text: 'x'.repeat(2000) } })).statusCode).toBe(409);
  });

  it('falls back to the lite TTS model when the primary is overloaded', async () => {
    const { client, generateContent } = ttsClient(async (req: { model: string }) => { if (req.model === 'tts-primary') throw new Error('503 UNAVAILABLE'); return { candidates: [{ content: { parts: [{ inlineData: { data: pcm.toString('base64') } }] } }] }; });
    vi.stubEnv('TTS_FALLBACKS', 'tts-lite');
    const { post, note } = await speechApp(createSpeechGenerator(client, 'tts-primary'));
    expect((await post({ lang: 'en', text: note })).statusCode).toBe(200);
    expect(generateContent.mock.calls.map(c => (c[0] as { model: string }).model)).toEqual(['tts-primary', 'tts-lite']);
    vi.unstubAllEnvs();
  });

  it('answers 503 when Gemini hangs past the time limit (15 s in production, 60 ms here)', async () => {
    const { client } = ttsClient(() => new Promise(() => undefined));
    const repo = new MemoryRepo(); const app = await createApp({ repo, config, log: () => undefined, speech: createSpeechGenerator(client, 'tts-primary', 'Kore', 60) }); apps.push(app);
    const note = (await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } })).json().text as string;
    const pending = app.inject({ method: 'POST', url: '/api/handover/speech', payload: { lang: 'en', text: note } });
    const res = await pending;
    expect(res.statusCode).toBe(503); expect(res.json().error).toMatch(/unavailable/i);
  });

  it('answers 503 when Gemini is not configured, and keeps the last note per language in the service', async () => {
    const repo = new MemoryRepo(); const app = await createApp({ repo, config, log: () => undefined }); apps.push(app);
    const note = (await app.inject({ method: 'POST', url: '/api/handover/summary', payload: { lang: 'en' } })).json().text as string;
    const res = await app.inject({ method: 'POST', url: '/api/handover/speech', payload: { lang: 'en', text: note } });
    expect(res.statusCode).toBe(503); expect(res.json().error).toMatch(/not configured/i);
    const svc = createHandoverService(); const orders = await repo.listOrders(); await svc(orders, 'hi');
    expect(svc.last('hi')).toBe(templateSummary(handoverFacts(orders), 'hi')); expect(svc.last('en')).toBeUndefined();
  });
});
