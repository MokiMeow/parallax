// Second-ear check: extract asset and spare IDs from what the person actually said (Gemini's input transcript)
// and compare them with the ID Gemini put into a tool call. The benchmark showed the model substituting a
// spoken SKU with the approved one in 10 of 12 trials, so a tool argument is never trusted on its own.

const DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', shunya: '0', sunya: '0',
  one: '1', won: '1', ek: '1', aek: '1',
  two: '2', to: '2', too: '2', do: '2', doh: '2',
  three: '3', teen: '3', tin: '3',
  four: '4', for: '4', char: '4', chaar: '4',
  five: '5', paanch: '5', panch: '5',
  six: '6', chhe: '6', che: '6', chheh: '6',
  seven: '7', saat: '7', sat: '7',
  eight: '8', aath: '8', ath: '8',
  nine: '9', nau: '9', no: '9',
};
const NUMBER_WORDS: Record<string, string> = {
  ten: '10', das: '10', eleven: '11', gyarah: '11', gyara: '11', twelve: '12', barah: '12', bara: '12',
  thirteen: '13', terah: '13', fourteen: '14', chaudah: '14', fifteen: '15', pandrah: '15',
  sixteen: '16', solah: '16', seventeen: '17', satrah: '17', eighteen: '18', atharah: '18', nineteen: '19', unnis: '19',
  twenty: '20', bees: '20', bis: '20', 'twenty-one': '21', ikkis: '21', ekkis: '21', 'twenty-two': '22', bais: '22',
  thirty: '30', tees: '30', 'thirty-one': '31', iktis: '31', ikattis: '31',
};
const DEVANAGARI = '०१२३४५६७८९';
const LETTER_WORDS: Record<string, string> = { bee: 'B', be: 'B', b: 'B', see: 'C', si: 'C', c: 'C', es: 'S', s: 'S', kay: 'K', k: 'K', sk: 'SK' };

/** Normalise a transcript into a token stream where digits and prefix letters are explicit. */
export function normaliseSpeech(text: string): string[] {
  const ascii = [...text].map(ch => { const i = DEVANAGARI.indexOf(ch); return i >= 0 ? String(i) : ch; }).join('');
  const raw = ascii.toLowerCase().replace(/twenty[\s-]one/g, 'twenty-one').replace(/twenty[\s-]two/g, 'twenty-two').replace(/thirty[\s-]one/g, 'thirty-one')
    .replace(/[^a-z0-9\s-]/g, ' ').split(/[\s]+/).flatMap(t => t.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/)).filter(Boolean);
  const out: string[] = [];
  for (const tok of raw) {
    const parts = tok.includes('-') && !NUMBER_WORDS[tok] ? tok.split('-').filter(Boolean) : [tok];
    for (const p of parts) {
      if (/^\d+$/.test(p)) out.push(p);
      else if (NUMBER_WORDS[p]) out.push(NUMBER_WORDS[p]);
      else if (DIGIT_WORDS[p] && out.length && /^(\d|B|C|SK|S|K)$/.test(out.at(-1) ?? '')) out.push(DIGIT_WORDS[p]);
      else if (LETTER_WORDS[p]) out.push(LETTER_WORDS[p]);
      else out.push(p);
    }
  }
  return out;
}

/** IDs of the given kind heard in the transcript, e.g. kind 'SK' -> ['SK-21'], kind 'asset' -> ['B-12']. */
export function heardIds(text: string, kind: 'SK' | 'asset'): string[] {
  return [...new Set(heardDetail(text, kind).map(h => h.id))];
}

/** Words that, right after an ID, take it back: "B-21 nahi", "not SK-21" is handled by the last-ID rule. */
const NEGATION = new Set(['nahi', 'nahin', 'nai', 'na', 'not', 'illa', 'alla', 'illai', 'alla', 'galat', 'wrong']);

/** Every ID heard, in order, with whether the speaker took it back straight after saying it. */
export function heardDetail(text: string, kind: 'SK' | 'asset'): { id: string; negated: boolean }[] {
  const toks = normaliseSpeech(text);
  const found: { id: string; negated: boolean }[] = [];
  for (let i = 0; i < toks.length; i++) {
    let prefix: string | undefined; let j = i;
    if (kind === 'SK') {
      if (toks[i] === 'SK') { prefix = 'SK'; j = i + 1; }
      else if (toks[i] === 'S' && toks[i + 1] === 'K') { prefix = 'SK'; j = i + 2; }
    } else if (toks[i] === 'B' || toks[i] === 'C') { prefix = toks[i]; j = i + 1; }
    if (!prefix) continue;
    let digits = '';
    while (j < toks.length && /^\d+$/.test(toks[j]!) && digits.length < 2) { digits += toks[j]; j++; }
    if (digits.length >= 2) found.push({ id: `${prefix}-${digits.slice(0, 2)}`, negated: NEGATION.has(toks[j] ?? '') });
  }
  return found;
}

export type HeardVerdict = { status: 'agrees' | 'no_id_heard' | 'disagrees'; heard: string[] };

/** Compare a tool argument with what was heard. Only an explicit, different ID counts as disagreement. */
export function checkHeard(arg: string, transcript: string, kind: 'SK' | 'asset'): HeardVerdict {
  const detail = heardDetail(transcript, kind);
  const heard = [...new Set(detail.map(h => h.id))];
  if (heard.length === 0) return { status: 'no_id_heard', heard };
  // With a correction the meant ID is the last one the speaker did not take back:
  // "B-21 nahi, B-12" and "B-12 hai, B-21 nahi" both mean B-12. If every ID was taken back, the last one is compared.
  const meant = [...detail].reverse().find(h => !h.negated) ?? detail.at(-1)!;
  return { status: meant.id === arg.toUpperCase() ? 'agrees' : 'disagrees', heard };
}
