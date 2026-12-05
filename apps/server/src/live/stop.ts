/**
 * Spoken safety stop. A worker who says a stop word gets an immediate WORKER_HOLD without waiting for Gemini.
 *
 * Rule (kept simple on purpose):
 * - Words are matched whole, case-insensitive, after splitting on anything that is not a letter, mark, digit or apostrophe.
 * - English: stop. Hindi: ruko, roko (Devanagari too). Kannada: nillisi, nillu. Tamil: niruthu/niruttu, nillu (and native script). Telugu: aapu, aapandi, aagu.
 * - The utterance must be a bare stop: only stop words plus a few fillers ("please", "sab", "everyone", "now").
 *   "Ruko, B-12 hai, B-21 nahi" is a correction, not a stop, and "bus stop" or "don't stop" do nothing.
 * - While the worker is still talking (final = false) it fires only on a repeated stop word ("stop stop", "ruko ruko"),
 *   so the start of a longer sentence cannot trigger it. At the end of the utterance one bare stop word is enough.
 */
const STOP_WORDS = new Set(['stop', 'ruko', 'roko', 'rugo', 'rooko', 'nillisi', 'nilisi', 'nillu', 'niruthu', 'niruttu', 'nirutthu', 'aapu', 'aapandi', 'aagu', 'ఆపు', 'ఆపండి', 'रुको', 'रोको', 'ನಿಲ್ಲಿಸಿ', 'ನಿಲ್ಲು', 'நிறுத்து', 'நில்லு']);
const FILLER = new Set(['please', 'now', 'everyone', 'everybody', 'all', 'sab', 'abhi', 'turant', 'jaldi', 'right', 'sabhi', 'सब', 'अभी']);

export function findStopWord(text: string, final = true): string | undefined {
  const words = text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}'’]+/u).filter(Boolean);
  const stops = words.filter(w => STOP_WORDS.has(w));
  if (!stops.length || words.some(w => !STOP_WORDS.has(w) && !FILLER.has(w))) return undefined;
  return final || stops.length >= 2 ? stops[0] : undefined;
}

/** One hold per utterance: after a stop fires, ignore further stop words for this long unless a new utterance began. */
export const STOP_DEBOUNCE_MS = 4000;
