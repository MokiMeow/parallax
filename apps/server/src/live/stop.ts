/**
 * Spoken safety stop. A worker who says a stop word gets an immediate WORKER_HOLD without waiting for Gemini.
 *
 * Rule (kept simple on purpose):
 * - Words are matched whole, case-insensitive, after splitting on anything that is not a letter, mark, digit or apostrophe.
 *   "stop" matches; "stops", "stopwatch", "nonstop" do not.
 * - English: stop. Hindi: ruko, roko (Devanagari too). Kannada: nillisi. Tamil: niruthu (and native script).
 * - If one of the previous two words is a negation (don't, dont, do not, never, not), the stop word is ignored.
 *   So "don't stop" and "do not stop" do nothing. Negation after the word ("ruko mat") is not handled.
 */
const STOP_WORDS = new Set(['stop', 'ruko', 'roko', 'nillisi', 'niruthu', 'रुको', 'रोको', 'ನಿಲ್ಲಿಸಿ', 'நிறுத்து']);
const NEGATION = new Set(["don't", 'dont', "don’t", 'not', 'never']);

export function findStopWord(text: string): string | undefined {
  const words = text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}'’]+/u).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!STOP_WORDS.has(w)) continue;
    if (NEGATION.has(words[i - 1] ?? '') || NEGATION.has(words[i - 2] ?? '')) continue;
    return w;
  }
  return undefined;
}

/** One hold per utterance: after a stop fires, ignore further stop words for this long unless a new utterance began. */
export const STOP_DEBOUNCE_MS = 4000;
