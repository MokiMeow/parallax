import { statusOf, type WorkOrder } from '@parallax/core';
import type { Utterance } from '../repo.js';
import { cleanName, cleanText, RECALL_SAY_QUOTES } from './recall.js';

export interface AskArgs { question?: unknown; order?: unknown }
export const ASK_MAX_ORDERS = 8;
export const ASK_QUOTES_PER_ORDER = 3;
export const ASK_AUDIT_LINES = 5;
export const ASK_QUOTE_CHARS = 200;
export const ASK_MAX_JSON = 7000;
const ASK_STOP = new Set(['what', 'did', 'does', 'say', 'said', 'about', 'the', 'why', 'who', 'was', 'were', 'and', 'for', 'are', 'how', 'when', 'tell', 'you', 'has', 'have', 'with', 'this', 'that', 'last', 'shift', 'ask']);

/** Normalise "wo 1043", "WO-1043" or "1043" to WO-1043. Anything else is ignored. */
export function orderIdFrom(text: unknown): string | undefined {
  const m = typeof text === 'string' ? /\b(?:WO)?[\s-]*(\d{3,5})\b/i.exec(text.toUpperCase()) : null;
  return m ? `WO-${m[1]}` : undefined;
}

/**
 * Read-only summary across all orders for the next shift: status, open holds with next step, reservation state,
 * the last 5 audit lines and transcript quotes that match the question. A pure function of the records it is
 * given: it never touches the command executor. Output is capped in orders, quotes and total size.
 */
export function askRecord(orders: WorkOrder[], transcripts: Map<string, Utterance[]>, args: AskArgs) {
  const question = typeof args.question === 'string' ? cleanText(args.question).slice(0, 200) : '';
  const wanted = orderIdFrom(args.order) ?? orderIdFrom(question);
  const terms = question.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(t => t.length >= 3 && !ASK_STOP.has(t) && !/^(wo-?)?\d{3,5}$/.test(t));
  const pool = [...orders].sort((a, b) => a.id.localeCompare(b.id)).filter(o => !wanted || o.id === wanted);
  const items = pool.slice(0, ASK_MAX_ORDERS).map(o => {
    const quotes = terms.length ? (transcripts.get(o.id) ?? [])
      .filter(u => { const hay = `${u.text} ${u.actor}`.toLowerCase(); return terms.some(t => hay.includes(t)); })
      .slice(-ASK_QUOTES_PER_ORDER).map(u => ({ at: u.at, speaker: u.speaker, role: u.role, name: cleanName(u.actor), quote: cleanText(u.text).slice(0, ASK_QUOTE_CHARS) })) : [];
    const r = o.reservation;
    return {
      order: o.id, title: cleanText(o.title).slice(0, 80), status: statusOf(o), revision: o.revision,
      holds: o.holds.map(h => ({ code: h.code, message: cleanText(h.message).slice(0, 160), nextStep: cleanText(h.nextStep).slice(0, 160), raisedBy: h.role ?? cleanName(h.by) })),
      reservation: r ? { sku: r.sku, state: r.state, proposedBy: cleanName(r.proposedBy), readbackBy: r.readback ? cleanName(r.readback.by) : null, reservedBy: r.reservedBy ? cleanName(r.reservedBy) : null } : null,
      recentAudit: o.audit.slice(-ASK_AUDIT_LINES).map(a => ({ at: a.at, who: `${cleanName(a.actor.displayName)} (${a.actor.role})`, command: a.command, ok: a.ok, message: cleanText(a.message).slice(0, 160) })),
      quotes,
    };
  });
  // Hard size cap: drop quotes first, then old audit lines, from the last order backwards, then whole orders.
  while (JSON.stringify(items).length > ASK_MAX_JSON) {
    const q = [...items].reverse().find(i => i.quotes.length); if (q) { q.quotes.pop(); continue; }
    const a = [...items].reverse().find(i => i.recentAudit.length > 1); if (a) { a.recentAudit.shift(); continue; }
    items.pop();
  }
  return {
    ok: true, count: items.length, orders: items,
    say: items.length
      ? `Answer only from these records. Say IDs digit by digit. Say if the record does not hold the answer; do not guess. ${RECALL_SAY_QUOTES}`
      : `No such order was found. Say so; do not guess. ${RECALL_SAY_QUOTES}`,
  };
}
