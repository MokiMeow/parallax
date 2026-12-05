import Fastify, { type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { Firestore } from '@google-cloud/firestore';
import { randomUUID } from 'node:crypto';
import { createSeed, metrics, mistakesStopped, replay, replayMatches, statusOf, type Actor, type CommandName, type WorkOrder } from '@parallax/core';
import { agentActor, localAgentActor, issueSession, secretEqual, sessionSchema, Unauthorized, verifyGoogleIdToken, verifySession, type IdTokenVerifier } from './auth.js';
import { OrderBus } from './bus.js';
import { createCommandExecutor, type CommandExecutor, type CommandLog } from './commands.js';
import type { Config } from './config.js';
import { CloudEvidenceStore, FirestoreEvidenceIndex, MAX_EVIDENCE_BYTES, MemoryEvidenceIndex, MemoryEvidenceStore, type EvidenceStore } from './evidence.js';
import { OrderNotFound, type Repo } from './repo.js';
import { envelopeSchema, orderIdSchema } from './validation.js';
import { createHandoverService, LANGUAGES, MAX_NOTE_CHARS, MAX_TTS_IN_FLIGHT, type SpeechGenerator, type SummaryGenerator } from './handover.js';
import { benchmarkProof, LiveStats } from './proof.js';

export interface AppOptions {
  repo: Repo; config: Config; bus?: OrderBus; execute?: CommandExecutor; verifier?: IdTokenVerifier;
  evidence?: EvidenceStore; now?: () => number; log?: CommandLog; staticRoot?: string;
  summary?: SummaryGenerator; speech?: SpeechGenerator; stats?: LiveStats;
}
export async function createApp(options: AppOptions) {
  const { repo, config } = options;
  const app = Fastify({ logger: false, bodyLimit: MAX_EVIDENCE_BYTES, trustProxy: true });
  const now = options.now ?? Date.now;
  const log = options.log ?? (line => { process.stdout.write(`${JSON.stringify(line)}\n`); });
  if (config.agentDevToken && config.repo === 'memory') log({ severity: 'WARNING', event: 'agent_dev_mode', message: 'Local supervisor dev authentication is enabled for loopback clients with the memory repository.' });
  const handover = createHandoverService(options.summary, log, now);
  const stats = options.stats ?? new LiveStats();
  const benchmark = benchmarkProof();
  const bus = options.bus ?? new OrderBus();
  const index = !options.evidence && config.repo === 'firestore'
    ? new FirestoreEvidenceIndex(new Firestore({ projectId: config.project, ignoreUndefinedProperties: true })) : new MemoryEvidenceIndex();
  const evidence = options.evidence ?? (config.evidenceBucket ? new CloudEvidenceStore(config.evidenceBucket, undefined, index) : new MemoryEvidenceStore(index));
  const execute = options.execute ?? createCommandExecutor(repo, bus, options.log ?? (line => { process.stdout.write(`${JSON.stringify(line)}\n`); }), evidence);
  // Helmet's default CSP falls back to default-src 'self' for media, which blocks the blob: URL the
  // spoken handover plays from ("no supported source" on the live site). Allow blob: for media and images only.
  await app.register(helmet, { contentSecurityPolicy: { directives: { 'media-src': ["'self'", 'blob:'], 'img-src': ["'self'", 'data:', 'blob:'] } } });
  await app.register(rateLimit, { global: false });
  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: MAX_EVIDENCE_BYTES }, (_request, body, done) => done(null, body));
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof Unauthorized) return reply.code(401).send({ error: 'Authentication required.' });
    if (error instanceof OrderNotFound) return reply.code(404).send({ error: 'Order not found.' });
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid request.' });
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ error: 'Too many requests. Please wait a minute and try again.' });
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: status === 413 ? 'Evidence exceeds 1.5 MB.' : 'Invalid request.' });
    return reply.code(500).send({ error: 'Request failed.' });
  });
  // Session token travels in x-session-token. Cloud Run's front end checks any
  // Authorization: Bearer header as a Google token and rejects ours, so the
  // Authorization form is kept only for local runs and older clients.
  const bearer = (req: FastifyRequest) => {
    const own = req.headers['x-session-token'];
    if (typeof own === 'string' && own.length > 0 && own.length <= 8192) return own;
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) throw new Unauthorized();
    return authorization.slice(7);
  };
  const admin = (req: FastifyRequest): boolean => {
    const key = req.headers['admin_key'] ?? req.headers['admin-key'] ?? req.headers['x-admin-key'];
    return Boolean(config.adminKey && typeof key === 'string' && secretEqual(key, config.adminKey));
  };
  const webActor = (req: FastifyRequest): Actor => admin(req)
    ? { role: 'supervisor', userId: 'demo-admin', displayName: 'Supervisor', via: 'web' }
    : verifySession(bearer(req), config, now());
  const enterpriseActor = (req: FastifyRequest) => {
    const user = req.headers['x-parallax-user'];
    if (user !== undefined && typeof user !== 'string') throw new Unauthorized();
    const token = bearer(req);
    // Use the transport peer, never req.ip or forwarded headers, for this privilege.
    return localAgentActor(token, user, req.raw.socket.remoteAddress, config)
      ?? agentActor(token, user, config, options.verifier ?? verifyGoogleIdToken);
  };
  const idOf = (req: FastifyRequest): string => orderIdSchema.parse((req.params as { id?: string }).id);
  const getOrder = async (req: FastifyRequest) => {
    const order = await repo.getOrder(idOf(req));
    if (!order) throw new OrderNotFound();
    return order;
  };
  const summaries = async () => (await repo.listOrders()).map(order => ({ ...order, status: statusOf(order) }));
  const commandHandler = async (req: FastifyRequest, actor: Actor) => {
    const body = envelopeSchema.parse(req.body);
    // voice_check entries come only from the voice relay's second-ear check, never from HTTP clients.
    if (body.command === 'voice_check') throw Object.assign(new Error('Unknown command.'), { statusCode: 400 });
    const response = await execute(idOf(req), body.command as CommandName, body.args, { actor, now: new Date(now()).toISOString(), idempotencyKey: body.idempotencyKey, expectedRevision: body.expectedRevision });
    return { result: response.result, order: response.order };
  };
  // 30 per minute per IP: the demo director joins 3 seats per load, and retakes would hit a limit of 10.
  app.post('/api/session', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async req => ({ token: issueSession(sessionSchema.parse(req.body), config, now()) }));
  // Liveness for Cloud Run probes and the DEPLOY runbook. No state, no auth, no data.
  app.get('/healthz', async () => ({ ok: true }));
  app.get('/api/health', async () => ({ ok: true, demo: { partner: config.demoPublicReset } })); // Cloud Run reserves /healthz on run.app URLs
  app.get('/api/orders', summaries);
  app.get('/api/orders/:id', getOrder);
  app.get('/api/orders/:id/transcript', async req => { webActor(req); await getOrder(req); return repo.listTranscript(idOf(req)); });
  // Black box: re-run the logged commands through the same rules, from the seed. Read-only, same access as GET /api/orders/:id.
  app.get('/api/orders/:id/replay', async req => {
    const order = await getOrder(req);
    const seed = createSeed().orders.find(o => o.id === order.id);
    if (!seed) throw new OrderNotFound();
    const frames = replay(seed, order.audit);
    const compact = (o: WorkOrder) => ({
      revision: o.revision, status: statusOf(o), expectedAsset: o.expectedAsset, approvedSku: o.approvedSku, holds: o.holds, observations: o.observations,
      confirmations: o.confirmations, reservation: o.reservation ?? null, evidence: o.evidence, review: o.review ?? null, closure: o.closure ?? null,
    });
    return {
      orderId: order.id, title: order.title, matches: replayMatches(order, frames, seed),
      initial: compact(seed),
      frames: frames.map(f => ({ seq: f.event.seq, at: f.event.at, actor: f.event.actor, command: f.event.command, args: f.event.args, ok: f.event.ok, code: f.event.code, message: f.event.message, revisionBefore: f.event.revisionBefore, revisionAfter: f.event.revisionAfter, holdChanges: f.event.holdChanges ?? null, consistent: f.consistent, state: compact(f.order) })),
    };
  });
  // Every blocked command across all orders. Read-only, same access as GET /api/orders.
  app.get('/api/report', async () => mistakesStopped(await repo.listOrders()));
  app.get('/api/inventory', () => repo.getInventory());
  app.get('/api/metrics', async () => metrics(await repo.listOrders()));
  app.get('/api/proof', () => ({ live: stats.snapshot(), benchmark, tests: { note: 'run npm test' } }));
  app.post('/api/handover/summary', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async req => {
    const { lang } = z.strictObject({ lang: z.enum(LANGUAGES) }).parse(req.body);
    return handover(await repo.listOrders(), lang);
  });
  let ttsInFlight = 0;
  app.post('/api/handover/speech', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { lang, text } = z.strictObject({ lang: z.enum(LANGUAGES), text: z.string().min(1).max(MAX_NOTE_CHARS) }).parse(req.body);
    // Only the note this server last generated may be voiced, so this is not a general text-to-speech service.
    if (text !== handover.last(lang)) return reply.code(409).send({ error: 'Text does not match the latest handover note. Generate the note first.' });
    if (!options.speech) return reply.code(503).send({ error: 'Spoken handover is not available: Gemini is not configured.' });
    // Global cap on paid TTS calls: the route is unauthenticated, so per-IP rate limits alone do not bound spend.
    if (ttsInFlight >= MAX_TTS_IN_FLIGHT) return reply.code(429).send({ error: 'Spoken handover is busy. Please try again in a few seconds.' });
    ttsInFlight++;
    let wav: Buffer | undefined;
    try { wav = await options.speech.speak(text, lang); } finally { ttsInFlight--; }
    if (!wav) return reply.code(503).send({ error: 'Spoken handover is temporarily unavailable. Please read the note instead.' });
    return reply.header('Cache-Control', 'no-store').type('audio/wav').send(wav);
  });
  app.post('/api/orders/:id/commands', async req => commandHandler(req, webActor(req)));
  app.get('/api/agent/orders', async req => { await enterpriseActor(req); return summaries(); });
  app.get('/api/agent/orders/:id', async req => { await enterpriseActor(req); return getOrder(req); });
  app.get('/api/agent/orders/:id/evidence/:kind', async (req, reply) => {
    await enterpriseActor(req);
    const kind = z.enum(['completion_photo', 'part_tag']).parse((req.params as { kind: string }).kind);
    const order = await getOrder(req);
    const attached = kind === 'completion_photo' ? order.evidence.completionPhoto : order.evidence.partTag;
    const url = attached && await evidence.readUrl(order.id, attached.uri, now());
    if (!url) return reply.code(404).send({ error: 'Evidence not found.' });
    return reply.header('Cache-Control', 'no-store').send({ url });
  });
  app.post('/api/agent/orders/:id/commands', async req => commandHandler(req, await enterpriseActor(req)));
  app.post('/api/admin/reset', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async req => {
    if (!admin(req)) throw new Unauthorized();
    await repo.reset(new Date(now()).toISOString());
    const inventory = await repo.getInventory();
    for (const order of await repo.listOrders()) bus.emit({ order, inventory });
    return { ok: true };
  });
  // Public "Start fresh" for the hosted demo. Same reset as the admin route. Off (404) unless DEMO_PUBLIC_RESET=1.
  // Bounded two ways: 2 per minute per IP, and one reset per 30 s for everyone so a crowd cannot wipe a live run over and over.
  const DEMO_RESET_COOLDOWN_MS = 30_000; let lastDemoReset = -Infinity;
  app.post('/api/demo/reset', { config: { rateLimit: { max: 2, timeWindow: '1 minute' } } }, async (_req, reply) => {
    if (!config.demoPublicReset) return reply.code(404).send({ error: 'Not found.' });
    const wait = lastDemoReset + DEMO_RESET_COOLDOWN_MS - now();
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      return reply.code(429).header('Retry-After', String(seconds)).send({ error: `The demo was just reset. Try again in ${seconds} seconds.` });
    }
    lastDemoReset = now();
    await repo.reset(new Date(now()).toISOString());
    const inventory = await repo.getInventory();
    for (const order of await repo.listOrders()) bus.emit({ order, inventory });
    return { ok: true };
  });
  // Demo partner: a scripted checker (Anjali) for judges with one phone. Her actions go through the same executor and rules as a real checker.
  // Off (404) unless DEMO_PUBLIC_RESET=1, only for WO-1042, only the two demo tags, 20 per minute per IP.
  const DEMO_PARTNER_ORDER = 'WO-1042';
  const partnerBody = z.strictObject({ action: z.enum(['read', 'confirm']), asset: z.enum(['B-12', 'B-21']).optional() });
  const partnerActor: Actor = { role: 'checker', userId: 'demo-partner', displayName: 'Anjali (demo partner)', via: 'demo' };
  app.post('/api/demo/partner', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!config.demoPublicReset) return reply.code(404).send({ error: 'Not found.' });
    const body = partnerBody.parse(req.body);
    const order = await repo.getOrder(DEMO_PARTNER_ORDER);
    if (!order) throw new OrderNotFound();
    let command: CommandName; let args: Record<string, unknown>;
    if (body.action === 'read') {
      if (!body.asset) throw new z.ZodError([{ code: 'custom', path: ['asset'], message: 'Asset required.' }]);
      command = 'observe'; args = { asset: body.asset, source: 'speech' };
    } else {
      const seen = order.observations.checker?.asset;
      if (!seen) return reply.code(409).send({ error: 'Anjali has not read the tag yet.' });
      command = 'confirm'; args = { asset: seen };
    }
    const response = await execute(DEMO_PARTNER_ORDER, command, args, { actor: partnerActor, now: new Date(now()).toISOString(), idempotencyKey: `demo-partner:${randomUUID()}`, expectedRevision: order.revision });
    return { result: response.result, order: response.order };
  });
  app.post('/api/orders/:id/evidence', async (req, reply) => {
    const actor = webActor(req);
    if (actor.role !== 'field' && actor.role !== 'checker') return reply.code(403).send({ error: 'Only workers can upload evidence.' });
    const order = await getOrder(req);
    if (order.closure) return reply.code(409).send({ error: 'Order is closed.' });
    const body: unknown = req.body;
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'image/jpeg' || !Buffer.isBuffer(body) || body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff || body[body.length-2] !== 0xff || body[body.length-1] !== 0xd9) return reply.code(415).send({ error: 'JPEG evidence is required.' });
    return evidence.put(order.id, body, now());
  });
  app.get('/api/evidence/:id', async (req, reply) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id);
    const bytes = await evidence.get(id);
    if (!bytes) return reply.code(404).send({ error: 'Evidence not found.' });
    return reply.header('Cache-Control', 'private, max-age=900').type('image/jpeg').send(bytes);
  });
  const streams = new Set<ServerResponse>();
  app.get('/api/stream', async (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    streams.add(reply.raw);
    reply.raw.write(': connected\n\n');
    const unsubscribe = bus.onOrderChange(change => {
      if (!reply.raw.write(`event: order\ndata: ${JSON.stringify(change.order)}\n\nevent: inventory\ndata: ${JSON.stringify(change.inventory)}\n\n`)) reply.raw.end();
    });
    const unsubscribeTranscript = bus.onTranscript(u => {
      if (!reply.raw.write(`event: transcript\ndata: ${JSON.stringify({ orderId: u.orderId, id: u.id, at: u.at })}\n\n`)) reply.raw.end();
    });
    const heartbeat = setInterval(() => { if (!reply.raw.write(': heartbeat\n\n')) reply.raw.end(); }, 25000);
    heartbeat.unref();
    reply.raw.on('close', () => { clearInterval(heartbeat); unsubscribe(); unsubscribeTranscript(); streams.delete(reply.raw); });
  });
  app.addHook('preClose', async () => { for (const stream of streams) stream.end(); });
  const root = options.staticRoot ?? fileURLToPath(new URL('../../web/dist/', import.meta.url));
  if (existsSync(root)) {
    await app.register(fastifyStatic, { root });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && req.url !== '/live' && (req.headers.accept ?? '').includes('text/html')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found.' });
    });
  }
  return app;
}
