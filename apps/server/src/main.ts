import { Firestore } from '@google-cloud/firestore';
import { createSeed } from '@parallax/core';
import { createApp } from './app.js';
import { orderBus } from './bus.js';
import { configureCommands } from './commands.js';
import { readConfig } from './config.js';
import { FirestoreRepo, MemoryRepo, type Repo } from './repo.js';
import { verifySession } from './auth.js';
import { CloudEvidenceStore, FirestoreEvidenceIndex, MemoryEvidenceIndex, MemoryEvidenceStore, type EvidenceIndex } from './evidence.js';
import { attachLiveRelay, readLiveConfig } from './live/relay.js';
import { createModelClient } from './model.js';
import { createSpeechGenerator, createSummaryGenerator } from './handover.js';
import { LiveStats } from './proof.js';

async function main(): Promise<void> {
  const config = readConfig();
  let repo: Repo;
  let index: EvidenceIndex = new MemoryEvidenceIndex();
  if (config.repo === 'firestore') {
    const firestore = new Firestore({ projectId: config.project, ignoreUndefinedProperties: true });
    index = new FirestoreEvidenceIndex(firestore);
    const persistent = new FirestoreRepo(firestore);
    await persistent.initialize(new Date().toISOString());
    repo = persistent;
  } else repo = new MemoryRepo(createSeed(new Date().toISOString()));
  const log = (line: Record<string, string | number | boolean>) => { process.stdout.write(`${JSON.stringify(line)}\n`); };
  const evidence = config.evidenceBucket ? new CloudEvidenceStore(config.evidenceBucket, undefined, index) : new MemoryEvidenceStore(index);
  const execute = configureCommands(repo, log, evidence);
  const live = readLiveConfig();
  // Vertex serves gemini-3.8-live in us-central1 (LIVE_LOCATION) but Flash, TTS and vision only at global
  // (MODEL_LOCATION); checked 5 Dec 2026. Without MODEL_LOCATION both use LIVE_LOCATION.
  const ai = createModelClient(live, process.env.MODEL_LOCATION ?? live.location);
  const liveAi = createModelClient(live);
  const stats = new LiveStats();
  const app = await createApp({ config, repo, bus: orderBus, execute, evidence, stats, summary: ai ? createSummaryGenerator(ai) : undefined, speech: ai ? createSpeechGenerator(ai) : undefined });
  const relay = attachLiveRelay(app.server, { repo, bus: orderBus, execute, evidence, config: live, ai, liveAi, stats, log, verify: token => verifySession(token, config, Date.now()) });
  app.addHook('preClose', async () => relay.close());
  log({ severity: 'INFO', event: 'live_config', backend: live.backend, model: live.model });
  // Cloud Run needs the container interface. Local development stays on loopback.
  await app.listen({ port: config.port, host: config.production ? '0.0.0.0' : '127.0.0.1' });
  const address = app.server.address();
  log({ severity: 'INFO', event: 'listening', port: typeof address === 'object' && address ? address.port : config.port });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close().catch(() => { process.exitCode = 1; }); });
}
main().catch(() => { process.stderr.write('Server failed to start. Check configuration and service access.\n'); process.exitCode = 1; });
