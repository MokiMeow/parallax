import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChatCircleText, MagnifyingGlass, Sparkle } from '@phosphor-icons/react';
import { getTranscript, onTranscriptPing, type Utterance } from '../lib/api';

const ROLE: Record<string, string> = { field: 'field', checker: 'checker', stores: 'stores', supervisor: 'supervisor' };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

/** Everything said on one work order, from the server record. Search filters it; Gemini answers the same question with recall_conversation. */
export function Conversation({ orderId, auth, limit = 8 }: { orderId: string; auth: { token?: string; adminKey?: string }; limit?: number }) {
  const [items, setItems] = useState<Utterance[] | undefined>();
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [err, setErr] = useState('');
  const can = Boolean(auth.token || auth.adminKey);
  const load = useCallback(() => {
    if (!can) return;
    void getTranscript(orderId, auth).then(x => { setItems(x); setErr(''); }).catch(e => setErr((e as Error).message));
  }, [orderId, auth.token, auth.adminKey, can]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); return onTranscriptPing(id => { if (id === orderId) load(); }); }, [load, orderId]);

  const shown = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (u: Utterance) => !terms.length || terms.some(t => `${u.text} ${u.actor} ${u.role}`.toLowerCase().includes(t));
    const list = (items ?? []).filter(hit);
    return all || terms.length ? list : list.slice(-limit);
  }, [items, q, all, limit]);

  return (
    <section className="panel">
      <div className="panel-h"><ChatCircleText size={15} />Conversation<span className="sub">· every word on the record</span><div className="grow" />{items ? <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>{items.length} lines</span> : null}</div>
      <div className="panel-b col" style={{ gap: 10, paddingTop: 4 }}>
        {!can ? <div className="muted" style={{ fontSize: 13 }}>Join the crew, or add the admin key, to read the conversation.</div> : (<>
          <label className="row input" style={{ height: 34, gap: 8, padding: '0 10px' }}>
            <MagnifyingGlass size={14} color="var(--faint)" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search what was said, e.g. B-21 or Anjali" style={{ border: 0, outline: 0, background: 'transparent', font: 'inherit', flex: 1, minWidth: 0, color: 'var(--display)' }} aria-label="Search the conversation" />
          </label>
          {err ? <div style={{ color: 'var(--hold-ink)', fontSize: 13 }}>{err}</div> : null}
          {items && !items.length ? <div className="muted" style={{ fontSize: 13 }}>Nothing said yet. Speech from Gemini Live sessions on this order appears here.</div> : null}
          {items && items.length && !shown.length ? <div className="muted" style={{ fontSize: 13 }}>No line mentions that.</div> : null}
          <div className="convo">
            {shown.map(u => (
              <div key={u.id} className={`convo-i ${u.speaker}`}>
                <span className="t">{time(u.at)}</span>
                <span className="b">
                  <span className="w">{u.speaker === 'gemini' ? <><Sparkle size={11} weight="fill" color="var(--accent)" /> Gemini</> : <>{u.actor} · {ROLE[u.role] ?? u.role}</>}{u.toolCallId ? <span className="faint"> · led to an action</span> : null}</span>
                  <span className="x" lang={u.lang}>{u.text}</span>
                </span>
              </div>
            ))}
          </div>
          {items && items.length > limit && !q ? <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setAll(a => !a)}>{all ? 'Show latest only' : `Show all ${items.length}`}</button> : null}
          <div className="faint" style={{ fontSize: 12 }}>Forgot what someone said? Ask Gemini, for example "Anjali ne tag ke baare mein kya bola?" It quotes this record and changes nothing.</div>
        </>)}
      </div>
    </section>
  );
}
