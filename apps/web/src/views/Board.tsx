import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowCounterClockwise, Image, Key, ShieldCheck, Sparkle } from '@phosphor-icons/react';
import { AuditFeed, Brand, Convergence, Holds, Plate, StatusPill, Steps, describe, statusOf, who } from '../components/ui';
import { Clock, DotNum, Led, Seg, Ticker } from '../components/instrument';
import { evidenceUrl, getInventory, getMetrics, listOrders, resetDemo, sendCommand, subscribe, type AuditEvent, type Inventory, type WorkOrder } from '../lib/api';

interface Metrics { overall: { timeToConfirmMs: number | null; falseHolds: number; wrongSpareBlocks: number; readbackMismatches: number; returnedJobs: number; holdsByCode: Record<string, number>; toolCallLatencyMs: { p50: number | null; p95: number | null }; commandsByChannel: Record<string, number> } }
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? undefined : ms / 1000);
type Ev = AuditEvent & { orderId: string };
const VIA: Record<string, string> = { live: 'Gemini Live', enterprise: 'Gemini Enterprise', web: 'web', system: 'system' };

export function Board() {
  const [orders, setOrders] = useState<Record<string, WorkOrder>>({});
  const [inv, setInv] = useState<Inventory>({});
  const [m, setM] = useState<Metrics | undefined>();
  const [sel, setSel] = useState(new URLSearchParams(location.search).get('order') ?? 'WO-1042');
  const [tab, setTab] = useState<'order' | 'handover'>('order');

  const refreshMetrics = () => void getMetrics().then(x => setM(x as unknown as Metrics)).catch(() => undefined);
  useEffect(() => {
    void listOrders().then(l => setOrders(Object.fromEntries(l.map(o => [o.id, o])))).catch(() => undefined);
    void getInventory().then(setInv).catch(() => undefined);
    refreshMetrics();
    return subscribe(o => { setOrders(p => ({ ...p, [o.id]: o })); refreshMetrics(); }, setInv);
  }, []);
  const list = Object.values(orders).sort((a, b) => a.id.localeCompare(b.id));
  const o = orders[sel];
  const all: Ev[] = useMemo(() => list.flatMap(x => x.audit.map(e => ({ ...e, orderId: x.id }))).sort((a, b) => a.at.localeCompare(b.at)), [list]);
  const ov = m?.overall;
  const ttc = secs(ov?.timeToConfirmMs);
  const holdsOpen = list.reduce((n, x) => n + x.holds.length, 0);
  const heardBlocks = all.filter(e => e.code === 'HEARD_MISMATCH').length;

  const tickerItems = all.slice(-12).reverse().map(e => (
    <><b>{e.orderId}</b> <span className={e.ok ? '' : 'bad'}>{e.ok ? '' : 'Blocked: '}{describe(e)}</span> · {e.actor.displayName} via {VIA[e.actor.via] ?? e.actor.via}</>
  ));

  return (
    <>
      <div className="topbar">
        <Brand sub={<b>Control room</b>} />
        <span className="label" style={{ marginLeft: 6 }}>Unit 3 · Cooling water bay</span>
        <div className="grow" />
        <span className="label row" style={{ gap: 7 }}><Led kind={holdsOpen ? 'hold' : 'ok'} />{holdsOpen ? `${holdsOpen} hold${holdsOpen > 1 ? 's' : ''} open` : 'No holds'}</span>
        <Clock />
        <a className="btn ghost sm" href="/proof">Proof</a>
        <div className="tabs"><button className={`tab ${tab === 'order' ? 'on' : ''}`} onClick={() => setTab('order')}>Live</button><button className={`tab ${tab === 'handover' ? 'on' : ''}`} onClick={() => setTab('handover')}>Handover</button></div>
      </div>
      <Ticker items={tickerItems.length ? tickerItems : [<>Waiting for the first action from the floor</>]} seconds={Math.max(30, tickerItems.length * 6)} />
      <div className="page">
        {tab === 'handover' ? <Handover orders={list} inv={inv} /> : (
          <div className="bento">
            {o ? (
              <div className="panel scan span-8 row-2" style={{ display: 'flex', flexDirection: 'column' }}>
                <span className="corner">REV {o.revision} · LIVE</span>
                <div className="panel-b col" style={{ gap: 6, paddingBottom: 0 }}>
                  <div className="row label" style={{ gap: 10 }}><span>{o.id}</span><span>·</span><span>{o.site}</span></div>
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--display)', lineHeight: 1.15 }} className="grow">{o.title}</div>
                    <StatusPill status={statusOf(o)} />
                  </div>
                </div>
                <div className="panel-b grow" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div className="label" style={{ marginBottom: 6 }}>Parallax · two lines of sight against the order</div>
                  <Convergence o={o} />
                </div>
                <div className="panel-b" style={{ borderTop: '1px solid var(--line)' }}><Steps o={o} /></div>
              </div>
            ) : <div className="panel panel-b span-8 row-2 muted">Loading orders…</div>}

            <div className="span-4 row-2 kpis">
              <Kpi k="Time to confirm asset" corner="P50" empty={ttc === undefined ? 'After both workers confirm' : undefined}><DotNum value={ttc} digits={ttc !== undefined && ttc < 10 ? 1 : 0} unit="s" size={44} /></Kpi>
              <Kpi k="Voice to action" corner="P50" empty={secs(ov?.toolCallLatencyMs.p50) === undefined ? 'After the first spoken action' : undefined}><DotNum value={secs(ov?.toolCallLatencyMs.p50)} digits={2} unit="s" size={44} /></Kpi>
              <Kpi k="Wrong spares stopped" corner="SAFETY"><DotNum value={ov?.wrongSpareBlocks ?? 0} size={44} /><Seg n={8} filled={ov?.wrongSpareBlocks ?? 0} /></Kpi>
              <Kpi k="Readback mismatches caught" corner="STORES"><DotNum value={ov?.readbackMismatches ?? 0} size={44} /><Seg n={8} filled={ov?.readbackMismatches ?? 0} /></Kpi>
              <Kpi k="Jobs returned for evidence" corner="REVIEW"><DotNum value={ov?.returnedJobs ?? 0} size={44} /><Seg n={8} filled={ov?.returnedJobs ?? 0} /></Kpi>
              <Kpi k="Second-ear blocks" sub={`False holds ${ov?.falseHolds ?? 0}`} corner="VOICE"><DotNum value={heardBlocks} size={44} /><Seg n={8} filled={heardBlocks} /></Kpi>
            </div>

            {o ? (<>
              <div className="panel span-4">
                <div className="panel-h">{o.closure ? 'Closure' : 'Exceptions'}<div className="grow" />{o.holds.length ? <span style={{ color: 'var(--hold)' }}>{o.holds.length} open</span> : null}</div>
                <div className="panel-b col">
                  {o.closure ? (
                    <div className="row" style={{ gap: 12 }}>
                      <ShieldCheck size={28} color="var(--ok)" weight="fill" />
                      <div><div style={{ fontWeight: 600, color: 'var(--display)' }}>Closed · <span className="mono">{o.closure.receiptId}</span></div><div className="muted" style={{ fontSize: 12.5 }}>Approved by {who(o, o.closure.by)} at revision {o.closure.revision}<br />{new Date(o.closure.at).toLocaleString('en-IN')}</div></div>
                    </div>
                  ) : o.holds.length ? <Holds holds={o.holds} /> : <div className="row muted" style={{ gap: 8 }}><Led kind="ok" />Nothing blocking this order.</div>}
                </div>
              </div>
              <div className="panel span-4">
                <div className="panel-h">Spare<div className="grow" />{o.reservation ? <span>{o.reservation.state.replaceAll('_', ' ')}</span> : null}</div>
                <div className="panel-b col" style={{ gap: 10 }}>
                  {o.reservation ? (<>
                    <div className="row" style={{ gap: 12 }}><Plate id={o.reservation.sku} size="md" state={o.reservation.state === 'reserved' || o.reservation.state === 'consumed' ? 'good' : undefined} /><div className="muted" style={{ fontSize: 12.5 }}>{inv[o.reservation.sku]?.name}<br />requested by {who(o, o.reservation.proposedBy)}</div></div>
                    {o.reservation.readback ? <div className="row" style={{ fontSize: 13, gap: 8 }}><Led kind={o.reservation.readback.matched ? 'ok' : 'hold'} />Readback <span className="mono">{o.reservation.readback.sku}</span>{o.reservation.readback.matched ? 'matched' : 'mismatch'} · {who(o, o.reservation.readback.by)}</div> : <div className="row muted" style={{ fontSize: 13, gap: 8 }}><Led kind="on" />Waiting for stores readback</div>}
                  </>) : <div className="muted">Not requested yet. Approved spare <span className="mono" style={{ color: 'var(--text)' }}>{o.approvedSku}</span>.</div>}
                  <div className="label" style={{ marginTop: 4 }}>Free stock {o.approvedSku}</div>
                  <Seg n={6} filled={(inv[o.approvedSku]?.onHand ?? 0) - (inv[o.approvedSku]?.reserved ?? 0)} tone="ok" />
                </div>
              </div>
              <div className="panel span-4">
                <div className="panel-h"><Image size={13} /> Evidence</div>
                <div className="panel-b row" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <Shot label="Part tag" uri={o.evidence.partTag?.uri} note={o.evidence.partTag ? `Read ${o.evidence.partTag.read}${o.evidence.partTag.matches ? '' : ' · mismatch'}` : 'Missing'} bad={o.evidence.partTag ? !o.evidence.partTag.matches : false} />
                  <Shot label="Completion" uri={o.evidence.completionPhoto?.uri} note={o.evidence.completionPhoto ? 'Attached' : 'Missing'} />
                </div>
              </div>
            </>) : null}

            <div className="panel span-4">
              <div className="panel-h">Work orders<div className="grow" /><span>{list.length}</span></div>
              <div style={{ marginTop: 12 }}>
                {list.map(x => (
                  <button key={x.id} className={`order-li ${x.id === sel ? 'on' : ''}`} onClick={() => setSel(x.id)}>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--display)' }}>{x.id}</span><StatusPill status={statusOf(x)} />
                    <span className="muted" style={{ fontSize: 13, gridColumn: '1 / -1' }}>{x.title}</span>
                    {x.holds[0] ? <span style={{ fontSize: 12, gridColumn: '1 / -1', color: '#ff8a82' }}>{x.holds[0].message}</span> : null}
                  </button>
                ))}
              </div>
              <Supervisor o={o} />
            </div>
            <div className="panel span-5">
              <div className="panel-h">Activity · {o?.id}<div className="grow" /><span>{o?.audit.length ?? 0} actions</span></div>
              <div className="scroll" style={{ maxHeight: 520, marginTop: 12 }}><AuditFeed events={o?.audit ?? []} /></div>
            </div>
            <div className="panel span-3">
              <div className="panel-h">Every action, one dot</div>
              <div className="panel-b col" style={{ gap: 14 }}>
                <DotField events={all} />
                <div className="col" style={{ gap: 6, fontSize: 12.5 }}>
                  {(['live', 'enterprise', 'web'] as const).map(k => (
                    <div key={k} className="row"><Dot via={k} ok /><span className="grow muted">{k === 'live' ? 'Gemini Live (voice)' : k === 'enterprise' ? 'Gemini Enterprise (supervisor)' : 'Web and scan fallback'}</span><span className="mono">{ov?.commandsByChannel[k] ?? 0}</span></div>
                  ))}
                  <div className="row"><Dot via="live" ok={false} /><span className="grow muted">Blocked by the rules</span><span className="mono">{all.filter(e => !e.ok).length}</span></div>
                </div>
              </div>
            </div>
          </div>
        )}
        <div className="label" style={{ marginTop: 20 }}>{all.length} recorded actions across {list.length} orders · synthetic site data for the prototype</div>
      </div>
    </>
  );
}

function Kpi({ k, corner, children, empty, sub }: { k: string; corner: string; children: ReactNode; empty?: string; sub?: string }) {
  return (
    <div className="panel scan kpi">
      <span className="corner">{corner}</span>
      {empty ? <div className="kpi-empty"><Led kind="off" />{empty}</div> : <div className="col" style={{ gap: 10 }}>{children}</div>}
      <div className="k">{k}{sub ? <span className="faint" style={{ display: 'block', fontSize: 11.5, marginTop: 2 }}>{sub}</span> : null}</div>
    </div>
  );
}

function Dot({ via, ok }: { via: string; ok: boolean }) {
  const style: CSSProperties = !ok ? { background: 'var(--hold)', boxShadow: '0 0 6px rgba(255,59,48,.7)' } : via === 'live' ? { background: '#fff' } : via === 'enterprise' ? { background: 'transparent', boxShadow: 'inset 0 0 0 1.5px #fff' } : { background: '#555' };
  return <i style={{ width: 9, height: 9, borderRadius: '50%', display: 'inline-block', flex: 'none', ...style }} />;
}

function DotField({ events }: { events: Ev[] }) {
  const cells = 96;
  const shown = events.slice(-cells);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: 7 }} aria-label={`${events.length} actions`}>
      {Array.from({ length: cells }, (_, i) => {
        const e = shown[i];
        return <span key={i} title={e ? `${e.orderId} · ${describe(e)}` : undefined} style={{ display: 'grid', placeItems: 'center', height: 10, animation: e ? `enter .4s var(--out) ${i * 12}ms both` : undefined }}>{e ? <Dot via={e.actor.via} ok={e.ok} /> : <i style={{ width: 3, height: 3, borderRadius: '50%', background: '#2a2a2a' }} />}</span>;
      })}
    </div>
  );
}

function Shot({ label, uri, note, bad }: { label: string; uri?: string; note: string; bad?: boolean }) {
  return (
    <div className="col" style={{ gap: 7, flex: 1 }}>
      <div style={{ aspectRatio: '4/3', borderRadius: 10, overflow: 'hidden', background: 'repeating-linear-gradient(135deg, #0f0f0f 0 6px, #141414 6px 12px)', border: `1px solid ${bad ? 'var(--hold)' : 'var(--line2)'}`, display: 'grid', placeItems: 'center' }}>
        {uri ? <img src={evidenceUrl(uri)} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="label">No photo</span>}
      </div>
      <div className="row" style={{ fontSize: 12.5, gap: 7 }}><Led kind={uri ? (bad ? 'hold' : 'ok') : 'off'} /><b style={{ fontWeight: 500 }}>{label}</b> <span className={bad ? '' : 'muted'} style={bad ? { color: 'var(--hold)' } : undefined}>{note}</span></div>
    </div>
  );
}

/** Local fallback so the full loop can be tested without Gemini Enterprise. The real path is the ADK agent. */
function Supervisor({ o }: { o?: WorkOrder }) {
  const [key, setKey] = useState(sessionStorage.getItem('parallax.admin') ?? '');
  const [msg, setMsg] = useState('');
  const [reason, setReason] = useState('Completion photo does not show the seal. Retake it.');
  if (!o) return null;
  const run = async (command: string, args: Record<string, unknown> = {}) => {
    try { const r = await sendCommand(o.id, command, args, o.revision, { adminKey: key }); setMsg(r.result.ok ? r.result.message : `Blocked: ${r.result.message}${r.result.missing?.length ? ` (${r.result.missing.join(', ')})` : ''}`); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <details style={{ borderTop: '1px solid var(--line)', padding: '12px 16px' }}>
      <summary className="label row" style={{ gap: 6, cursor: 'pointer', listStyle: 'none' }}><Key size={12} /> Supervisor fallback (local only)</summary>
      <div className="col" style={{ marginTop: 10 }}>
        <div className="faint" style={{ fontSize: 12 }}>The supervisor normally approves in Gemini Enterprise. This exists for local testing.</div>
        <input className="input" style={{ height: 36 }} type="password" placeholder="Admin key" value={key} onChange={e => { setKey(e.target.value); sessionStorage.setItem('parallax.admin', e.target.value); }} />
        {key ? (<>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={() => void run('approve_closure')}>Approve closure</button>
            <button className="btn sm danger" onClick={() => void run('return_job', { reason })}>Return</button>
            <button className="btn sm ghost" onClick={() => void resetDemo(key).then(() => setMsg('Demo data reset.')).catch(e => setMsg((e as Error).message))}><ArrowCounterClockwise size={14} />Reset</button>
          </div>
          <input className="input" style={{ height: 34, fontSize: 12 }} value={reason} onChange={e => setReason(e.target.value)} />
        </>) : null}
        {msg ? <div style={{ fontSize: 12 }}>{msg}</div> : null}
      </div>
    </details>
  );
}

interface Note { text: string; lang: 'en' | 'hi'; model: string; generatedAt: string; sourceRevision?: number | string }
/** Gemini writes the handover from recorded facts only; the server checks every ID it mentions. */
function GeminiNote() {
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [notes, setNotes] = useState<Partial<Record<'en' | 'hi', Note>>>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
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
    <div className="panel scan">
      <div className="panel-h"><Sparkle size={13} />Handover note<div className="grow" />
        <div className="tabs" style={{ padding: 2 }}>{(['en', 'hi'] as const).map(l => <button key={l} className={`tab ${lang === l ? 'on' : ''}`} onClick={() => (notes[l] ? setLang(l) : void run(l))}>{l === 'en' ? 'English' : 'हिन्दी'}</button>)}</div>
      </div>
      <div className="panel-b col" style={{ gap: 12 }}>
        {n ? <div className="note" lang={lang}>{n.text}</div> : <div className="muted">{busy ? 'Writing from the recorded facts…' : 'One paragraph for the next shift, written from the record below. Nothing is added that the record does not hold.'}</div>}
        {err ? <div className="row" style={{ color: 'var(--hold)', fontSize: 13 }}><Led kind="hold" />{err}</div> : null}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={busy} onClick={() => void run(lang)}><Sparkle size={14} />{n ? 'Rewrite' : busy ? 'Writing' : 'Write with Gemini'}</button>
          {n ? <span className="label" style={{ textTransform: 'none', letterSpacing: 0 }}>{n.model === 'template' ? 'Template (no Gemini configured)' : n.model} · {new Date(n.generatedAt).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })} IST · IDs checked against the record</span> : null}
        </div>
      </div>
    </div>
  );
}

function Handover({ orders, inv }: { orders: WorkOrder[]; inv: Inventory }) {
  return (
    <div className="col" style={{ gap: 10 }}>
      <div style={{ marginBottom: 6 }}><div style={{ fontSize: 22, fontWeight: 600, color: 'var(--display)' }}>Shift handover</div><div className="muted">Which asset was verified, which part went in, and what is still due, with the reason and the next step.</div></div>
      <GeminiNote />
      {orders.map(o => {
        const verified = o.confirmations.field === o.revision && o.confirmations.checker === o.revision;
        const changed = o.audit.filter(e => e.ok && e.revisionAfter !== e.revisionBefore).map(describe);
        return (
          <div key={o.id} className="panel scan">
            <div className="panel-h" style={{ paddingBottom: 12, borderBottom: '1px solid var(--line)' }}><span style={{ color: 'var(--display)' }}>{o.id}</span><span style={{ textTransform: 'none', letterSpacing: 0, fontFamily: 'var(--sans)', fontSize: 13.5, color: 'var(--muted)' }}>{o.title}</span><div className="grow" /><StatusPill status={statusOf(o)} /></div>
            <div className="panel-b" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 16 }}>
              <div className="col" style={{ gap: 7 }}><span className="label">Verified asset</span>{verified || o.closure ? <span><Plate id={o.expectedAsset} size="md" state="good" /></span> : <span className="muted">Not yet verified{o.observations.field || o.observations.checker ? ` (field ${o.observations.field?.asset ?? '-'}, checker ${o.observations.checker?.asset ?? '-'})` : ''}</span>}</div>
              <div className="col" style={{ gap: 7 }}><span className="label">Part installed</span>{o.reservation?.state === 'consumed' ? <span className="row"><Plate id={o.reservation.sku} size="sm" /> <span className="muted">{inv[o.reservation.sku]?.name}</span></span> : o.reservation ? <span className="muted">{o.reservation.sku} {o.reservation.state.replaceAll('_', ' ')}</span> : <span className="muted">None yet</span>}</div>
              <div className="col" style={{ gap: 7 }}><span className="label">Still due</span>{o.closure ? <span className="row" style={{ color: 'var(--ok)' }}><Led kind="ok" />Nothing. Receipt <span className="mono">{o.closure.receiptId}</span></span> : o.holds.length ? o.holds.map((h, i) => <span key={i}><b style={{ color: 'var(--hold)', fontWeight: 600 }}>{h.message}</b> <span className="muted">Next: {h.nextStep}</span></span>) : <span className="muted">Continue: {statusOf(o).replaceAll('_', ' ')}</span>}</div>
            </div>
            {changed.length ? <div className="panel-b faint" style={{ paddingTop: 0, fontSize: 12 }}>This shift: {changed.join(' · ')}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
