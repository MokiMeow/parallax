import type { Utterance } from '../repo.js';

export type RecallWho = 'field' | 'checker' | 'stores' | 'any';
export interface RecallArgs { who?: unknown; about?: unknown; last?: unknown }
export const RECALL_DEFAULT = 10;
export const RECALL_MAX = 50;

const WHO = new Set(['field', 'checker', 'stores', 'any']);

/** Read-only lookup over a stored transcript. Returns utterances verbatim, oldest first. */
export function recallConversation(all: Utterance[], args: RecallArgs) {
  const who: RecallWho = typeof args.who === 'string' && WHO.has(args.who) ? args.who as RecallWho : 'any';
  const about = typeof args.about === 'string' ? args.about.trim().slice(0, 100) : '';
  const n = typeof args.last === 'number' && Number.isFinite(args.last) ? Math.min(RECALL_MAX, Math.max(1, Math.floor(args.last))) : RECALL_DEFAULT;
  // A named role means what that person said, so Gemini's own replies are left out unless who is 'any'.
  let hits = who === 'any' ? all : all.filter(u => u.speaker === 'person' && u.role === who);
  const terms = about.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(t => t.length >= 2);
  if (terms.length) hits = hits.filter(u => { const text = u.text.toLowerCase(); return terms.some(t => text.includes(t)); });
  const utterances = hits.slice(-n).map(u => ({ at: u.at, speaker: u.speaker, role: u.role, name: u.actor, text: u.text }));
  return {
    ok: true, count: utterances.length, utterances,
    say: utterances.length ? 'Quote the text of these utterances exactly, with who said it. Do not paraphrase IDs.' : 'Nothing matching was said on this order. Say so; do not guess.',
  };
}
