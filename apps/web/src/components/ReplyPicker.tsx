import { useState } from 'react';
import { Translate } from '@phosphor-icons/react';
import { getReply, REPLY_LANGS, saveReply, type ReplyLang } from '../lib/reply';
import type { useLive } from '../lib/useLive';

/** "Reply in" control. Changing it mid-conversation tells Gemini at once; it also applies to the next session. */
export function ReplyPicker({ live, compact }: { live: ReturnType<typeof useLive>; compact?: boolean }) {
  const [v, setV] = useState<ReplyLang>(getReply);
  return (
    <label className={`reply-pick ${compact ? 'compact' : ''}`} title="Language Gemini replies in">
      <Translate size={compact ? 13 : 14} aria-hidden />
      {compact ? null : <span className="reply-pick-k">Reply in</span>}
      <select aria-label="Language Gemini replies in" value={v} onChange={e => { const n = e.target.value as ReplyLang; setV(n); saveReply(n); live.client.current?.setReply(n); }}>
        {REPLY_LANGS.map(l => <option key={l.id} value={l.id}>{compact ? l.short : l.label}</option>)}
      </select>
    </label>
  );
}
