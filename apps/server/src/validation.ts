import { z } from 'zod';
import type { Command, CommandName } from '@parallax/core';
const text = z.string().trim().min(1).max(2000);
const tag = z.string().trim().min(1).max(100);
const empty = z.strictObject({});
const schemas = {
  observe: z.strictObject({ asset: tag, source: z.enum(['speech', 'camera', 'speech+camera', 'scan']) }),
  confirm: z.strictObject({ asset: tag }),
  hold: z.strictObject({ reason: text }), resume: empty,
  propose_spare: z.strictObject({ sku: tag }), stores_readback: z.strictObject({ sku: tag }),
  stores_confirm: empty, reaffirm_reservation: empty,
  release_reservation: z.strictObject({ reason: text }),
  record_progress: z.strictObject({ text, kind: z.enum(['progress', 'exception']) }),
  attach_evidence: z.strictObject({ kind: z.enum(['completion_photo', 'part_tag']), uri: z.string().min(1).max(2048).refine(s => /^(gs:\/\/|https:\/\/|\/api\/evidence\/)/.test(s)), read: tag.optional() }).refine(v => v.kind !== 'part_tag' || Boolean(v.read)),
  submit_for_review: empty, return_job: z.strictObject({ reason: text }), approve_closure: empty,
  change_expected_asset: z.strictObject({ asset: tag, reason: text }),
  voice_check: z.strictObject({ tool: tag, proposed: tag, heard: z.array(tag).max(10), source: z.enum(['voice', 'camera']).optional() }),
} satisfies Record<CommandName, z.ZodType>;
export const envelopeSchema = z.strictObject({ command: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()), expectedRevision: z.number().int().positive(), idempotencyKey: z.string().min(1).max(200) });
export const orderIdSchema = z.string().regex(/^WO-\d{1,12}$/);
export const contextSchema = z.strictObject({
  actor: z.strictObject({ role: z.enum(['field', 'checker', 'stores', 'supervisor']), userId: z.string().min(1).max(200), displayName: z.string().min(1).max(100), sessionId: z.string().min(1).max(200).optional(), via: z.enum(['live', 'web', 'enterprise', 'system', 'demo']) }),
  now: z.iso.datetime({ offset: true }), idempotencyKey: z.string().min(1).max(200), expectedRevision: z.number().int().positive(),
  timing: z.strictObject({ speechEndMs: z.number().nonnegative().optional(), toolCallMs: z.number().nonnegative().optional(), latencyMs: z.number().nonnegative().optional() }).optional(),
});
export function parseCommand(command: string, args: unknown): Command {
  if (!Object.hasOwn(schemas, command)) throw new z.ZodError([{ code: 'custom', path: ['command'], message: 'Unknown command.' }]);
  return { command, args: schemas[command as CommandName].parse(args) } as Command;
}
