import { randomBytes } from 'node:crypto';
import { z } from 'zod';
export interface Config {
  port: number; repo: 'memory' | 'firestore'; project?: string; evidenceBucket?: string;
  sessionSecret: string; crewCode: string; adminKey?: string; serviceUrl?: string; agentSaEmail?: string; agentDevToken?: string; production: boolean; demoPublicReset: boolean;
}
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  if (production && (!env.SESSION_SECRET || !env.CREW_CODE)) throw new Error('SESSION_SECRET and CREW_CODE are required in production.');
  return {
    port: z.coerce.number().int().min(0).max(65535).parse(env.PORT ?? 8080),
    repo: z.enum(['memory', 'firestore']).parse(env.REPO ?? 'memory'), project: env.GOOGLE_CLOUD_PROJECT,
    evidenceBucket: env.EVIDENCE_BUCKET || undefined, sessionSecret: env.SESSION_SECRET || randomBytes(32).toString('hex'),
    // Local sessions stay disabled until a crew code is deliberately configured.
    crewCode: env.CREW_CODE || '', adminKey: env.ADMIN_KEY || undefined,
    serviceUrl: env.SERVICE_URL || undefined, agentSaEmail: env.AGENT_SA_EMAIL || undefined,
    agentDevToken: env.AGENT_DEV_TOKEN ? z.string().min(24).max(4096).parse(env.AGENT_DEV_TOKEN) : undefined, production,
    // Public demo only: lets anyone reset the demo job (rate limited). Off unless DEMO_PUBLIC_RESET=1.
    demoPublicReset: env.DEMO_PUBLIC_RESET === '1',
  };
}
