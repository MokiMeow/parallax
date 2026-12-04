import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import type { Actor } from '@parallax/core';
import type { Config } from './config.js';
export const sessionSchema = z.strictObject({ role: z.enum(['field', 'checker', 'stores']), displayName: z.string().trim().min(1).max(100), crewCode: z.string().min(1).max(200) });
const claimsSchema = z.strictObject({ role: z.enum(['field', 'checker', 'stores']), userId: z.string().uuid(), displayName: z.string().min(1).max(100), exp: z.number().int() });
export class Unauthorized extends Error { constructor() { super('Authentication required.'); } }
export function secretEqual(a: string, b: string): boolean {
  const digest = (s: string) => createHmac('sha256', 'parallax-secret-comparison').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}
export function issueSession(input: z.infer<typeof sessionSchema>, config: Config, now: number): string {
  if (!config.crewCode || !secretEqual(input.crewCode, config.crewCode)) throw new Unauthorized();
  const payload = Buffer.from(JSON.stringify({ role: input.role, displayName: input.displayName, userId: randomUUID(), exp: Math.floor(now / 1000) + 12 * 60 * 60 })).toString('base64url');
  const signature = createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
export function verifySession(token: string, config: Config, now: number): Actor {
  if (token.length > 2048) throw new Unauthorized();
  const parts = token.split('.');
  const payload = parts[0]; const signature = parts[1];
  if (parts.length !== 2 || !payload || !signature) throw new Unauthorized();
  const expected = createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
  if (!secretEqual(signature, expected)) throw new Unauthorized();
  try {
    const claims = claimsSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    if (claims.exp <= Math.floor(now / 1000)) throw new Unauthorized();
    return { role: claims.role, userId: claims.userId, displayName: claims.displayName, via: 'web' };
  } catch { throw new Unauthorized(); }
}
export interface AgentClaims { email?: string; email_verified?: boolean; sub?: string }
export type IdTokenVerifier = (token: string, audience: string) => Promise<AgentClaims | undefined>;
const client = new OAuth2Client();
export const verifyGoogleIdToken: IdTokenVerifier = async (idToken, audience) => (await client.verifyIdToken({ idToken, audience })).getPayload();
export function localAgentActor(token: string, user: string | undefined, address: string | undefined, config: Config): Actor | undefined {
  if (!config.agentDevToken) return undefined;
  // Always compare equal-length digests, including for wrong-length input.
  const matches = secretEqual(token, config.agentDevToken);
  if (!matches) return undefined;
  if (config.repo !== 'memory' || !address || !isLoopback(address)) throw new Unauthorized();
  try {
    const userId = user === undefined ? 'local-supervisor' : z.string().trim().min(1).max(200).parse(user);
    return { role: 'supervisor', userId, displayName: 'Supervisor', via: 'enterprise' };
  } catch { throw new Unauthorized(); }
}
export function isLoopback(address: string): boolean {
  return /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(address) && address.split('.').every(n => Number(n) <= 255)
    || address === '::1' || /^::ffff:127\.(?:\d{1,3}\.){2}\d{1,3}$/i.test(address) && isLoopback(address.slice(7));
}
export async function agentActor(token: string, user: string | undefined, config: Config, verifier: IdTokenVerifier): Promise<Actor> {
  if (!config.serviceUrl || !config.agentSaEmail) throw new Unauthorized();
  try {
    const claims = await verifier(token, config.serviceUrl);
    if (claims?.email !== config.agentSaEmail || claims.email_verified !== true) throw new Unauthorized();
    const userId = user ? z.string().trim().min(1).max(200).parse(user) : claims.sub;
    if (!userId) throw new Unauthorized();
    return { role: 'supervisor', userId, displayName: 'Supervisor', via: 'enterprise' };
  } catch { throw new Unauthorized(); }
}
