import { apply } from './rules.js';
import { createSeed } from './seed.js';
import type { AuditEvent, Command, Inventory, State, WorkOrder } from './types.js';

export interface ReplayFrame {
  event: AuditEvent;
  order: WorkOrder;
  inventory: Inventory;
  /** The re-run produced the same ok, code, message and revisions that the log recorded. */
  consistent: boolean;
}

/**
 * Re-run each audited command through the same `apply` used in production, starting from the seed order.
 * Time, actor, idempotency key and timing come from the log. Returns the order state after each event.
 *
 * Two kinds of log entry are not run through `apply` as written, because production did not either:
 * - EVIDENCE_UNKNOWN: a server-side rejection (the photo was never uploaded for this order). It only adds an audit entry.
 * - STALE_REVISION: the log keeps the revision the order had, not the revision the caller expected. The caller's
 *   expected revision is rebuilt as one that cannot match, so the same rule refuses it again.
 */
export function replay(seedOrder: WorkOrder, events: AuditEvent[], inventory: Inventory = createSeed().inventory): ReplayFrame[] {
  let state: State = { order: structuredClone(seedOrder), inventory: structuredClone(inventory) };
  const frames: ReplayFrame[] = [];
  for (const event of events) {
    const ctx = {
      actor: structuredClone(event.actor), now: event.at, idempotencyKey: event.idempotencyKey,
      expectedRevision: event.code === 'STALE_REVISION' ? event.revisionBefore - 1 : event.revisionBefore,
      ...(event.timing ? { timing: structuredClone(event.timing) } : {}),
    };
    let consistent: boolean;
    if (event.code === 'EVIDENCE_UNKNOWN') {
      const order = structuredClone(state.order);
      order.audit.push(structuredClone(event));
      state = { order, inventory: state.inventory };
      consistent = !event.ok && event.revisionBefore === event.revisionAfter;
    } else {
      const applied = apply(state, { command: event.command, args: structuredClone(event.args) } as Command, ctx);
      state = { order: applied.order, inventory: applied.inventory };
      const got = applied.order.audit.at(-1)!;
      consistent = got.ok === event.ok && got.code === event.code && got.message === event.message
        && got.revisionBefore === event.revisionBefore && got.revisionAfter === event.revisionAfter;
    }
    frames.push({ event, order: structuredClone(state.order), inventory: structuredClone(state.inventory), consistent });
  }
  return frames;
}

/** Seed observations carry the seed's own creation time, which the log cannot know. Blank those before comparing. */
function normalise(o: WorkOrder): WorkOrder {
  const copy = structuredClone(o);
  for (const obs of Object.values(copy.observations)) if (obs.by.startsWith('seed-')) obs.at = '';
  return copy;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)]));
  return value;
}

/**
 * True when every step was consistent and the replayed final order equals the stored order, field by field,
 * including holds, reservation, evidence, review, closure, receipt id and the audit trail. The only field not
 * compared is the creation time of seed observations. Event times are taken from the log, so they match exactly.
 */
export function replayMatches(stored: WorkOrder, frames: ReplayFrame[], seedOrder?: WorkOrder): boolean {
  if (!frames.every(f => f.consistent)) return false;
  const last = frames.at(-1)?.order ?? seedOrder;
  if (!last) return true;
  return JSON.stringify(canonical(normalise(last))) === JSON.stringify(canonical(normalise(stored)));
}
