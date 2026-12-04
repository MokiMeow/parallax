import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SidebarSimple, SpeakerHigh, Stop, X, ArrowCounterClockwise, ArrowSquareOut, CheckCircle, CircleDashed, ClockCounterClockwise, FilmStrip, Gauge, Prohibit, Image as ImageIcon, Key, Package, ShieldCheck, Sparkle, SpinnerGap, Tag, WarningCircle } from '@phosphor-icons/react';
import { AuditFeed, Brand, Convergence, Holds, Plate, StatusPill, Steps, describe, statusOf, who } from '../components/ui';
import { Clock, Led, Seg, useCountUp } from '../components/instrument';
import { Conversation } from '../components/Conversation';
import { ReplayPanel } from '../components/Replay';
import { DecisionInbox } from '../vendor/affectui/decision-inbox';
import { evidenceUrl, getInventory, getMetrics, listOrders, resetDemo, sendCommand, subscribe, type Inventory, type WorkOrder } from '../lib/api';

interface Metrics { overall: { timeToConfirmMs: number | null; falseHolds: number; wrongSpareBlocks: number; readbackMismatches: number; returnedJobs: number; holdsByCode: Record<string, number>; toolCallLatencyMs: { p50: number | null; p95: number | null }; commandsByChannel: Record<string, number> } }
const NEXT: Record<string, string> = { verifying: 'Next: both workers read the asset tag', verified: 'Next: request the approved spare', in_progress: 'Next: finish the job and attach evidence', awaiting_review: 'Next: supervisor review' };
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? undefined : ms / 1000);
const hhmm = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : '');

export function Board() {
  const [orders, setOrders] = useState<Record<string, WorkOrder>>({});
  const [inv, setInv] = useState<Inventory>({});
  const [m, setM] = useState<Metrics | undefined>();
  const [sel, setSel] = useState(new URLSearchParams(location.search).get('order') ?? 'WO-1042');
  const [tab, setTab] = useState<'order' | 'handover'>('order');
  const [replayOf, setReplayOf] = useState<string | undefined>();
  const narrow = () => window.matchMedia('(max-width: 1100px)').matches;
  const [side, setSide] = useState(() => !narrow() && localStorage.getItem('parallax.side') !== 'closed');
  const toggleSide = (v: boolean) => { setSide(v); if (!narrow()) localStorage.setItem('parallax.side', v ? 'open' : 'closed'); };
  const pickOrder = (id: string) => { setSel(id); setTab('order'); if (narrow()) setSide(false); };

  const refreshMetrics = () => void getMetrics().then(x => setM(x as unknown as Metrics)).catch(() => undefined);
  useEffect(() => {
    void listOrders().then(l => setOrders(Object.fromEntries(l.map(o => [o.id, o])))).catch(() => undefined);
    void getInventory().then(setInv).catch(() => undefined);
    refreshMetrics();
    return subscribe(o => { setOrders(p => ({ ...p, [o.id]: o })); refreshMetrics(); }, setInv);
  }, []);
  const list = useMemo(() => Object.values(orders).sort((a, b) => a.id.localeCompare(b.id)), [orders]);
  const o = orders[sel];
  const groups = {
    need: list.filter(x => !x.closure && (x.holds.length || x.review?.state === 'pending')),
    open: list.filter(x => !x.closure && !x.holds.length && x.review?.state !== 'pending'),
    done: list.filter(x => x.closure),
  };
  const heardBlocks = list.reduce((n, x) => n + x.audit.filter(e => e.code === 'HEARD_MISMATCH' || e.code === 'CAMERA_MISMATCH').length, 0);
  const ov = m?.overall;

  return (
    <div className={`shell ${side ? '' : 'side-closed'}`}>
      {side ? <div className="side-scrim" onClick={() => toggleSide(false)} /> : null}
      <aside className="side" aria-hidden={!side}>
        <div className="row"><Brand /><div className="grow" /><button className="icon-btn" aria-label="Close sidebar" title="Close sidebar" onClick={() => toggleSide(false)}><X size={15} /></button></div>
        <button className={`nav-i ${tab === 'order' ? 'on' : ''}`} onClick={() => { setTab('order'); if (narrow()) setSide(false); }}><Gauge size={16} />Control room</button>
        <button className={`nav-i ${tab === 'handover' ? 'on' : ''}`} onClick={() => { setTab('handover'); if (narrow()) setSide(false); }}><ClockCounterClockwise size={16} />Shift handover</button>
        <a className="nav-i" href="/proof"><ShieldCheck size={16} />How it decides<ArrowSquareOut size={12} className="n" /></a>
        <a className="nav-i" href="/report"><Prohibit size={16} />Mistakes stopped<ArrowSquareOut size={12} className="n" /></a>
        <a className="nav-i" href="/labels"><Tag size={16} />Print tag labels<ArrowSquareOut size={12} className="n" /></a>
        <Group title="Needs attention" need orders={groups.need} sel={sel} onSel={pickOrder} />
        <Group title="In progress" orders={groups.open} sel={sel} onSel={pickOrder} />
        <Group title="Closed this shift" orders={groups.done} sel={sel} onSel={pickOrder} />
        <div className="grow" />
        <div className="faint" style={{ fontSize: 11.5, padding: '12px 9px 2px' }}>Unit 3 · Cooling water bay · Shift A<br />Synthetic site data for the prototype</div>
      </aside>

      <main className="main">
        <div className="main-h">
          {side ? null : <><button className="icon-btn" aria-label="Open sidebar" title="Open sidebar" onClick={() => toggleSide(true)}><SidebarSimple size={16} /></button>{groups.need.length ? <span className="chip hold" style={{ marginRight: 4 }}>{groups.need.length} needs attention</span> : null}</>}
          <span className="crumb">{tab === 'handover' ? <b>Shift handover</b> : <>Work orders <span className="faint">/</span> <b className="mono">{o?.id ?? ''}</b></>}</span>
          <div className="grow" />
          <Clock />
          {tab === 'order' && o ? <a className="btn sm" href={`/field?order=${o.id}`} target="_blank" rel="noreferrer">Open field view</a> : null}
        </div>

        {tab === 'handover' ? <div className="main-b" style={{ gridTemplateColumns: 'minmax(0, 860px)' }}><Handover orders={list} inv={inv} /></div> : !o ? <div className="main-b muted">Loading work orders…</div> : (
          <div className="main-b">
            <div className="col" style={{ gap: 16, minWidth: 0 }}>
              <header className="col" style={{ gap: 6, animation: 'enter .35s var(--out)' }} key={o.id}>
                <div className="row eyebrow" style={{ gap: 8 }}><span>{o.id}</span><span>·</span><span>{o.site}</span><span>·</span><span>Rev {o.revision}</span></div>
                <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
                  <h1 className="grow" style={{ fontSize: 28, lineHeight: 1.15, letterSpacing: '-0.03em' }}>{o.title}</h1>
                  <button className="btn sm" aria-pressed={replayOf === o.id} onClick={() => setReplayOf(replayOf === o.id ? undefined : o.id)}><FilmStrip size={14} />Replay</button>
                  <StatusPill status={statusOf(o)} />
                </div>
                <div className="muted">Approved spare <span className="mono ink">{o.approvedSku}</span>{o.task !== o.title ? ` · ${o.task}` : ''}</div>
              </header>

              {replayOf === o.id ? <ReplayPanel key={o.id + o.audit.length} orderId={o.id} onClose={() => setReplayOf(undefined)} /> : null}

              {o.holds.length ? <Holds holds={o.holds} /> : null}

              <section className="panel">
                <div className="panel-h">Two lines of sight<span className="sub">· both people must read the tag the order expects</span></div>
                <div className="panel-b" style={{ paddingTop: 18 }}><Convergence o={o} /></div>
                <div className="divider" />
                <div className="panel-b"><Steps o={o} /></div>
              </section>

              <div className="stats">
                <Stat k="Time to confirm asset" v={secs(ov?.timeToConfirmMs)} digits={1} unit="s" none="After both confirm" />
                <Stat k="Voice to checked action" v={secs(ov?.toolCallLatencyMs.p50)} digits={2} unit="s" h="p50" none="After a spoken action" />
                <Stat k="Second-ear blocks" v={heardBlocks} h={`False holds ${ov?.falseHolds ?? 0}`} bad={heardBlocks > 0} />
                <Stat k="Wrong spares stopped" v={ov?.wrongSpareBlocks ?? 0} bad={(ov?.wrongSpareBlocks ?? 0) > 0} />
                <Stat k="Readback mismatches" v={ov?.readbackMismatches ?? 0} bad={(ov?.readbackMismatches ?? 0) > 0} />
                <Stat k="Returned for evidence" v={ov?.returnedJobs ?? 0} />
              </div>

              <section className="panel">
                <div className="panel-h">Activity<span className="sub">· {o.audit.length} checked actions</span><div className="grow" /><span className="row faint" style={{ fontWeight: 400, fontSize: 12, gap: 12 }}><span className="row" style={{ gap: 5 }}><Led kind="on" />Gemini</span><span className="row" style={{ gap: 5 }}><Led kind="ok" />Confirmed</span><span className="row" style={{ gap: 5 }}><Led kind="hold" />Blocked</span></span></div>
                <div className="panel-b" style={{ paddingTop: 6 }}><AuditFeed events={o.audit} /></div>
              </section>
              <BoardConversation id={o.id} />
            </div>

            <div className="rail">
              <Decision o={o} />
              <section className="panel">
                <div className="panel-h"><Package size={15} />Spare<div className="grow" />{o.reservation ? <span className="chip">{o.reservation.state.replaceAll('_', ' ')}</span> : null}</div>
                <div className="panel-b col" style={{ gap: 12 }}>
                  {o.reservation ? (<>
                    <div className="row" style={{ gap: 12 }}><Plate id={o.reservation.sku} size="md" state={o.reservation.state === 'reserved' || o.reservation.state === 'consumed' ? 'good' : undefined} /><div style={{ fontSize: 13 }}><div className="ink">{inv[o.reservation.sku]?.name}</div><div className="muted">Requested by {who(o, o.reservation.proposedBy)}</div></div></div>
                    {o.reservation.readback ? <div className="row" style={{ fontSize: 13, gap: 8 }}><Led kind={o.reservation.readback.matched ? 'ok' : 'hold'} />Stores read back <span className="mono ink">{o.reservation.readback.sku}</span>{o.reservation.readback.matched ? '· matched' : '· mismatch'}</div> : <div className="row muted" style={{ fontSize: 13, gap: 8 }}><Led kind="on" />Waiting for stores to read it back</div>}
                  </>) : <div className="muted" style={{ fontSize: 13.5 }}>Not requested yet. Stores issues a kit only after both people confirm the asset.</div>}
                  <div>
                    <div className="row" style={{ fontSize: 12.5, marginBottom: 7 }}><span className="muted grow">Free stock of {o.approvedSku}</span><span className="mono ink">{(inv[o.approvedSku]?.onHand ?? 0) - (inv[o.approvedSku]?.reserved ?? 0)} of {inv[o.approvedSku]?.onHand ?? 0}</span></div>
                    <Seg n={Math.max(1, inv[o.approvedSku]?.onHand ?? 0)} filled={(inv[o.approvedSku]?.onHand ?? 0) - (inv[o.approvedSku]?.reserved ?? 0)} tone="ok" />
                  </div>
                </div>
              </section>
              <section className="panel">
                <div className="panel-h"><ImageIcon size={15} />Evidence</div>
                <div className="panel-b row" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <Shot label="Part tag" uri={o.evidence.partTag?.uri} note={o.evidence.partTag ? `Read ${o.evidence.partTag.read}` : 'Missing'} bad={o.evidence.partTag ? !o.evidence.partTag.matches : false} />
                  <Shot label="Completion" uri={o.evidence.completionPhoto?.uri} note={o.evidence.completionPhoto ? 'Attached' : 'Missing'} />
                </div>
              </section>
              <Supervisor o={o} />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function Group({ title, orders, sel, onSel, need }: { title: string; orders: WorkOrder[]; sel: string; onSel: (id: string) => void; need?: boolean }) {
  if (!orders.length) return null;
  return (
    <>
      <div className="side-g"><span>{title}</span><span className={need ? 'need' : ''}>{orders.length}</span></div>
      {orders.map(x => {
        const st = statusOf(x);
        const icon = st === 'on_hold' ? <WarningCircle size={16} weight="fill" color="var(--hold)" /> : st === 'closed' ? <CheckCircle size={16} weight="fill" color="var(--ok)" /> : st === 'awaiting_review' ? <ShieldCheck size={16} color="var(--accent)" /> : st === 'verifying' ? <CircleDashed size={16} color="var(--muted)" /> : <SpinnerGap size={16} color="var(--accent)" />;
        return (
          <button key={x.id} className={`order-li ${x.id === sel ? 'on' : ''}`} onClick={() => onSel(x.id)} title={x.holds[0]?.message ?? x.title}>
            {icon}
            <span className="t">{x.title}</span>
            <span className="when">{hhmm(x.audit.at(-1)?.at)}</span>
            <span className="id">{x.id}{x.holds[0] ? <span style={{ color: 'var(--hold-ink)', fontFamily: 'var(--sans)' }}> · {x.holds[0].code.replaceAll('_', ' ').toLowerCase()}</span> : null}</span>
          </button>
        );
      })}
    </>
  );
}

function Stat({ k, v, digits = 0, unit, h, none, bad }: { k: string; v?: number; digits?: number; unit?: string; h?: string; none?: string; bad?: boolean }) {
  const n = useCountUp(v ?? 0, 700);
  return (
    <div className={`stat ${bad ? 'bad' : ''}`}>
      <div className="k">{k}</div>
      {v === undefined ? <div className="v none">–</div> : <div className="v">{n.toFixed(digits)}{unit ? <span className="u">{unit}</span> : null}</div>}
      <div className="h">{v === undefined ? none : h ?? ' '}</div>
    </div>
  );
}

function Shot({ label, uri, note, bad }: { label: string; uri?: string; note: string; bad?: boolean }) {
  return (
    <div className="col" style={{ gap: 7, flex: 1, minWidth: 0 }}>
      <div style={{ aspectRatio: '4/3', borderRadius: 10, overflow: 'hidden', background: 'var(--s2)', border: `1px ${uri ? 'solid' : 'dashed'} ${bad ? 'var(--hold)' : 'var(--line2)'}`, display: 'grid', placeItems: 'center' }}>
        {uri ? <img src={evidenceUrl(uri)} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <ImageIcon size={20} color="var(--line3)" />}
      </div>
      <div style={{ fontSize: 12.5 }}><div className="ink" style={{ fontWeight: 500 }}>{label}</div><div style={{ color: bad ? 'var(--hold-ink)' : 'var(--muted)' }}>{note}{bad ? ' · mismatch' : ''}</div></div>
    </div>
  );
}

/** What the supervisor has to decide right now. The real path is the ADK agent in Gemini Enterprise. */
function Decision({ o }: { o: WorkOrder }) {
  const [key] = useAdminKey();
  const [msg, setMsg] = useState('');
  const pending = o.review?.state === 'pending' && !o.closure;
  if (o.closure) {
    return (
      <section className="panel" style={{ borderColor: 'var(--ok-line)' }}>
        <div className="panel-b row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <ShieldCheck size={26} weight="fill" color="var(--ok)" />
          <div style={{ fontSize: 13 }}><div className="ink" style={{ fontWeight: 600, fontSize: 14 }}>Closed · <span className="mono">{o.closure.receiptId}</span></div><div className="muted">Approved by {who(o, o.closure.by)} at revision {o.closure.revision}, {new Date(o.closure.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })}</div></div>
        </div>
      </section>
    );
  }
  if (!pending) {
    return (
      <section className="panel">
        <div className="panel-b row" style={{ gap: 10, fontSize: 13 }}><Led kind="off" /><span className="muted">No decision needed. The supervisor is asked once the job is submitted with evidence.</span></div>
      </section>
    );
  }
  const run = async (command: string, args: Record<string, unknown> = {}) => {
    try { const r = await sendCommand(o.id, command, args, o.revision, { adminKey: key }); setMsg(r.result.ok ? r.result.message : `Blocked: ${r.result.message}`); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      {key ? (
        <DecisionInbox key={o.id + o.revision} decisions={[{ id: o.id, title: `Approve closure of ${o.id}?`, detail: `Part tag ${o.evidence.partTag?.read ?? 'missing'} · completion photo ${o.evidence.completionPhoto ? 'attached' : 'missing'}`, primary: 'Approve', secondary: 'Return' }]}
          onDecide={(_, a) => void (a === 'primary' ? run('approve_closure') : run('return_job', { reason: 'Completion photo does not show the seal face. Retake.' }))} />
      ) : (
        <section className="panel" style={{ borderColor: 'var(--accent-line)' }}>
          <div className="panel-b col" style={{ gap: 6, fontSize: 13 }}>
            <div className="row ink" style={{ fontWeight: 600, fontSize: 14, gap: 8 }}><Led kind="on" />Waiting for the supervisor</div>
            <div className="muted">Asked in Gemini Enterprise. The agent shows the evidence and needs an explicit yes before the server closes the order.</div>
          </div>
        </section>
      )}
      {msg ? <div style={{ fontSize: 12.5 }} className="muted">{msg}</div> : null}
    </div>
  );
}

function BoardConversation({ id }: { id: string }) { const [key] = useAdminKey(); return <Conversation orderId={id} auth={{ adminKey: key || undefined }} />; }

function useAdminKey(): [string, (k: string) => void] {
  const [key, setKey] = useState(sessionStorage.getItem('parallax.admin') ?? '');
  useEffect(() => { const f = () => setKey(sessionStorage.getItem('parallax.admin') ?? ''); window.addEventListener('parallax-admin', f); return () => window.removeEventListener('parallax-admin', f); }, []);
  return [key, (k: string) => { sessionStorage.setItem('parallax.admin', k); setKey(k); window.dispatchEvent(new Event('parallax-admin')); }];
}

/** Local-only fallback so the loop can be tested without Gemini Enterprise. */
function Supervisor({ o }: { o: WorkOrder }) {
  const [key, setKey] = useAdminKey();
  const [msg, setMsg] = useState('');
  return (
    <details className="panel" style={{ padding: '12px 16px' }}>
      <summary className="row muted" style={{ gap: 7, cursor: 'pointer', listStyle: 'none', fontSize: 12.5 }}><Key size={13} />Local supervisor controls</summary>
      <div className="col" style={{ marginTop: 10, gap: 8 }}>
        <div className="faint" style={{ fontSize: 12 }}>For testing without Gemini Enterprise. Needs the server's admin key.</div>
        <input className="input" style={{ height: 34 }} type="password" placeholder="Admin key" value={key} onChange={e => setKey(e.target.value)} />
        {key ? <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => void resetDemo(key).then(() => setMsg('Demo data reset.')).catch(e => setMsg((e as Error).message))}><ArrowCounterClockwise size={14} />Reset demo data</button> : null}
        {msg ? <div style={{ fontSize: 12 }}>{msg}</div> : null}
        <div className="faint" style={{ fontSize: 11.5 }}>{o.id} · revision {o.revision}</div>
      </div>
    </details>
  );
}

interface Note { text: string; lang: 'en' | 'hi'; model: string; generatedAt: string }
/** Gemini writes the handover from recorded facts only; the server checks every ID it mentions. */
function GeminiNote() {
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [notes, setNotes] = useState<Partial<Record<'en' | 'hi', Note>>>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [speaking, setSpeaking] = useState<'idle' | 'loading' | 'playing'>('idle');
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const listen = async () => {
    const note = notes[lang]; if (!note) return;
    if (speaking === 'playing') { audio.current?.pause(); setSpeaking('idle'); return; }
    setSpeaking('loading'); setErr('');
    try {
      const r = await fetch('/api/handover/speech', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang, text: note.text }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})) as { message?: string }; throw new Error(r.status === 429 ? 'Too many requests. Try again in a minute.' : j.message ?? `Could not read it aloud (${r.status}).`); }
      const url = URL.createObjectURL(await r.blob());
      audio.current?.pause(); const a = new Audio(url); audio.current = a;
      a.onended = () => { setSpeaking('idle'); URL.revokeObjectURL(url); };
      await a.play(); setSpeaking('playing');
    } catch (e) { setErr((e as Error).message); setSpeaking('idle'); }
  };
  const run = async (l: 'en' | 'hi') => {
    setLang(l); setErr(''); setBusy(true);
    try {
      const r = await fetch('/api/handover/summary', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: l }) });
      if (!r.ok) throw new Error(r.status === 404 ? 'Handover writer is not available on this server.' : r.status === 429 ? 'Too many requests. Try again in a minute.' : `Request failed (${r.status})`);
      const n = (await r.json()) as Note; setNotes(p => ({ ...p, [l]: n }));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const n = notes[lang];
  return (
    <section className="panel" style={{ borderColor: n ? 'var(--accent-line)' : undefined }}>
      <div className="panel-h"><Sparkle size={15} color="var(--accent)" weight="fill" />Handover note<span className="sub">· written by Gemini from the record</span><div className="grow" />
        <div className="tabs">{(['en', 'hi'] as const).map(l => <button key={l} className={`tab ${lang === l ? 'on' : ''}`} onClick={() => (notes[l] ? setLang(l) : void run(l))}>{l === 'en' ? 'English' : 'हिन्दी'}</button>)}</div>
      </div>
      <div className="panel-b col" style={{ gap: 14 }}>
        {n ? <div className="note" lang={lang} key={lang + n.generatedAt} style={{ animation: 'enter .35s var(--out)' }}>{n.text}</div> : <div className="muted">{busy ? 'Writing from the recorded facts…' : 'One note for the incoming shift, from the record below. Gemini may not add anything the record does not hold; every ID it writes is checked.'}</div>}
        {err ? <div className="row" style={{ color: 'var(--hold-ink)', fontSize: 13 }}><Led kind="hold" />{err}</div> : null}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <button className={`btn sm ${n ? '' : 'accent'}`} disabled={busy} onClick={() => void run(lang)}>{busy ? <SpinnerGap size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Sparkle size={14} />}{n ? 'Rewrite' : busy ? 'Writing' : 'Write with Gemini'}</button>
          {n && n.model !== 'template' ? <button className="btn sm" disabled={speaking === 'loading'} onClick={() => void listen()}>{speaking === 'loading' ? <SpinnerGap size={14} style={{ animation: 'spin 1s linear infinite' }} /> : speaking === 'playing' ? <Stop size={14} weight="fill" /> : <SpeakerHigh size={14} />}{speaking === 'playing' ? 'Stop' : 'Listen'}</button> : null}
          {n ? <span className="faint" style={{ fontSize: 12 }}>{n.model === 'template' ? 'Template (Gemini unavailable)' : n.model} · {new Date(n.generatedAt).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })} IST · IDs checked against the record</span> : null}
        </div>
      </div>
    </section>
  );
}

function Handover({ orders, inv }: { orders: WorkOrder[]; inv: Inventory }) {
  return (
    <div className="col" style={{ gap: 14 }}>
      <header className="col" style={{ gap: 4 }}><h1 style={{ fontSize: 28, letterSpacing: '-0.03em' }}>Shift handover</h1><div className="muted">Which asset was verified, which part went in, and what is still due, with the reason and the next step.</div></header>
      <GeminiNote />
      {orders.map(o => {
        const verified = o.confirmations.field === o.revision && o.confirmations.checker === o.revision;
        const changed = o.audit.filter(e => e.ok && e.revisionAfter !== e.revisionBefore).map(describe);
        return (
          <section key={o.id} className="panel">
            <div className="panel-h" style={{ paddingBottom: 12, borderBottom: '1px solid var(--line)' }}><span className="mono">{o.id}</span><span className="sub">{o.title}</span><div className="grow" /><StatusPill status={statusOf(o)} /></div>
            <div className="panel-b" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 16 }}>
              <Cell k="Verified asset">{verified || o.closure ? <span><Plate id={o.expectedAsset} size="md" state="good" /></span> : <span className="muted">Not yet verified{o.observations.field || o.observations.checker ? ` (field ${o.observations.field?.asset ?? '–'}, checker ${o.observations.checker?.asset ?? '–'})` : ''}</span>}</Cell>
              <Cell k="Part installed">{o.reservation?.state === 'consumed' ? <span className="row"><Plate id={o.reservation.sku} size="sm" /> <span className="muted">{inv[o.reservation.sku]?.name}</span></span> : o.reservation ? <span className="muted">{o.reservation.sku} {o.reservation.state.replaceAll('_', ' ')}</span> : <span className="muted">None yet</span>}</Cell>
              <Cell k="Still due">{o.closure ? <span className="row" style={{ color: 'var(--ok-ink)' }}><Led kind="ok" />Nothing · <span className="mono">{o.closure.receiptId}</span></span> : o.holds.length ? o.holds.map((h, i) => <span key={i}><b style={{ color: 'var(--hold-ink)', fontWeight: 600 }}>{h.message}</b> <span className="muted">Next: {h.nextStep}</span></span>) : <span className="muted">{NEXT[statusOf(o)] ?? 'In progress'}</span>}</Cell>
            </div>
            {changed.length ? <div className="panel-b faint" style={{ paddingTop: 0, fontSize: 12.5 }}>This shift: {changed.join(' · ')}</div> : null}
          </section>
        );
      })}
    </div>
  );
}
function Cell({ k, children }: { k: string; children: ReactNode }) { return <div className="col" style={{ gap: 7 }}><span className="label">{k}</span>{children}</div>; }
