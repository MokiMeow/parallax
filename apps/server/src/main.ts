import { Firestore } from '@google-cloud/firestore';
import { createSeed } from '@parallax/core';
import { createApp } from './app.js';
import { orderBus } from './bus.js';
import { configureCommands } from './commands.js';
import { readConfig } from './config.js';
import { FirestoreRepo, MemoryRepo, type Repo } from './repo.js';

async function main(): Promise<void> {
  const config = readConfig();
  let repo: Repo;
  if (config.repo === 'firestore') {
    const firestore = new Firestore({ projectId: config.project, ignoreUndefinedProperties: true });
    const persistent = new FirestoreRepo(firestore);
    await persistent.initialize(new Date().toISOString());
    repo = persistent;
  } else repo = new MemoryRepo(createSeed(new Date().toISOString()));
  const log = (line: Record<string, string | number | boolean>) => { process.stdout.write(`${JSON.stringify(line)}\n`); };
  const execute = configureCommands(repo, log);
  const app = await createApp({ config, repo, bus: orderBus, execute });
  // Cloud Run needs the container interface. Local development stays on loopback.
  await app.listen({ port: config.port, host: config.production ? '0.0.0.0' : '127.0.0.1' });
  const address = app.server.address();
  log({ severity: 'INFO', event: 'listening', port: typeof address === 'object' && address ? address.port : config.port });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close().catch(() => { process.exitCode = 1; }); });
}
main().catch(() => { process.stderr.write('Server failed to start. Check configuration and service access.\n'); process.exitCode = 1; });
