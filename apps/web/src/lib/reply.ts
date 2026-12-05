/** The language Gemini Live replies in. Auto follows whoever is speaking; a fixed choice works like a translator. */
export type ReplyLang = 'auto' | 'en' | 'hi' | 'kn' | 'ta' | 'te';
export const REPLY_LANGS: { id: ReplyLang; label: string; short: string }[] = [
  { id: 'auto', label: 'Auto (my language)', short: 'Auto' }, { id: 'en', label: 'English', short: 'English' }, { id: 'hi', label: 'हिन्दी Hindi', short: 'हिन्दी' },
  { id: 'kn', label: 'ಕನ್ನಡ Kannada', short: 'ಕನ್ನಡ' }, { id: 'ta', label: 'தமிழ் Tamil', short: 'தமிழ்' }, { id: 'te', label: 'తెలుగు Telugu', short: 'తెలుగు' },
];
const KEY = 'parallax.reply';
export function getReply(): ReplyLang {
  try { const v = localStorage.getItem(KEY); return REPLY_LANGS.some(l => l.id === v) ? v as ReplyLang : 'auto'; } catch { return 'auto'; }
}
export function saveReply(v: ReplyLang): void { try { localStorage.setItem(KEY, v); } catch { /* private mode: still works for this session */ } }
