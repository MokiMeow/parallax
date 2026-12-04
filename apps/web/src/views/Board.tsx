import { useEffect, useMemo, useState } from 'react';
import { ArrowCounterClockwise, Image, Key, ShieldCheck } from '@phosphor-icons/react';
import { AuditFeed, Brand, Convergence, Holds, Plate, StatusPill, Steps, describe, statusOf } from '../components/ui';
import { evidenceUrl, getInventory, getMetrics, listOrders, resetDemo, sendCommand, subscribe, type Inventory, type WorkOrder } from '../lib/api';

interface Metrics { overall: { timeToConfirmMs: number | null; falseHolds: number; wrongSpareBlocks: number; readbackMismatches: number; returnedJobs: number; holdsByCode: Record<string, number>; toolCallLatencyMs: { p50: number | null; p95: number | null }; commandsByChannel: Record<string, number> } }
const sec = (ms: number | null | undefined) => (ms === null || ms === undefined ? '-' : ms >= 60000 ? `${(ms / 60000).toFixed(1)} min` : `${(ms / 1000).toFixed(ms < 10000 ? 2 : 0)} s`);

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
  const all = useMemo(() => list.flatMap(x => x.audit.map(e => ({ ...e, orderId: x.id }))).sort((a, b) => a.at.localeCompare(b.at)), [list]);
  const ov = m?.overall;

  return (
    <>
      <div className="topbar">
        <Brand sub={<b>Control room</b>} />
        <div className="grow" />
        <div className="tabs"><button className={`tab ${tab === 'order' ? 'on' : ''}`} onClick={() => setTab('order')}>Live orders</button><button className={`tab ${tab === 'handover' ? 'on' : ''}`} onClick={() => setTab('handover')}>Shift handover</button></div>
      </div>
      <div className="page">
        <div className="panel" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(120px, 1fr))', marginBottom: 16, overflowX: 'auto' }}>
          <div className="kpi"><div className="v">{sec(ov?.timeToConfirmMs)}</div><div className="k">Time to confirm asset</div></div>
          <div className="kpi"><div className="v">{sec(ov?.toolCallLatencyMs.p50)}</div><div className="k">Voice to action, p50</div></div>
          <div className="kpi"><div className="v">{sec(ov?.toolCallLatencyMs.p95)}</div><div className="k">Voice to action, p95</div></div>
          <div className="kpi"><div className="v">{ov?.wrongSpareBlocks ?? 0}</div><div className="k">Wrong spares stopped</div></div>
          <div className="kpi"><div className="v">{ov?.readbackMismatches ?? 0}</div><div className="k">Readback mismatches caught</div></div>
          <div className="kpi"><div className="v">{ov?.returnedJobs ?? 0}</div><div className="k">Jobs returned for evidence</div></div>
          <div className="kpi"><div className="v">{ov?.falseHolds ?? 0}</div><div className="k">False holds</div></div>
        </div>
        {tab === 'handover' ? <Handover orders={list} inv={inv} /> : (
          <div className="grid-board">
            <div className="panel">
              <div className="panel-h">Work orders</div>
              <div style={{ padding: 6 }}>
                {list.map(x => (
                  <button key={x.id} className={`order-li ${x.id === sel ? 'on' : ''}`} onClick={() => setSel(x.id)}>
                    <div className="row"><span className="mono" style={{ fontWeight: 700 }}>{x.id}</span><div className="grow" /><StatusPill status={statusOf(x)} /></div>
                    <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{x.title}</div>
                    {x.holds[0] ? <div style={{ fontSize: 12, marginTop: 4, color: '#ff9a92' }}>{x.holds[0].message}</div> : null}
                  </button>
                ))}
              </div>
              <Supervisor o={o} />
            </div>
            {o ? (
              <div className="col" style={{ gap: 16 }}>
                <div className="panel">
                  <div className="panel-b col" style={{ gap: 4 }}>
                    <div className="row"><span className="mono muted">{o.id} · revision {o.revision}</span><div className="grow" /><StatusPill status={statusOf(o)} /></div>
                    <div style={{ fontSize: 22, fontWeight: 650, letterSpacing: '-0.01em' }}>{o.title}</div>
                    <div className="muted">{o.site}{o.task !== o.title ? ` · ${o.task}` : ''}</div>
                  </div>
                  <div className="panel-b" style={{ paddingTop: 0 }}><Steps o={o} /></div>
                </div>
                <div className="panel"><div className="panel-h">Parallax · field and checker against the order</div><div className="panel-b"><Convergence o={o} /></div></div>
                <Holds holds={o.holds} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                  <div className="panel">
                    <div className="panel-h">Spare</div>
                    <div className="panel-b col" style={{ gap: 8 }}>
                      {o.reservation ? (<>
                        <div className="row"><Plate id={o.reservation.sku} size="md" state={o.reservation.state === 'reserved' || o.reservation.state === 'consumed' ? 'good' : undefined} /><span className="pill plain">{o.reservation.state.replaceAll('_', ' ')}</span></div>
                        <div className="muted" style={{ fontSize: 13 }}>{inv[o.reservation.sku]?.name} · requested by {o.reservation.proposedBy}</div>
                        {o.reservation.readback ? <div style={{ fontSize: 13 }}>Readback <span className="mono">{o.reservation.readback.sku}</span> {o.reservation.readback.matched ? <span style={{ color: 'var(--ok)' }}>matched</span> : <span style={{ color: 'var(--hold)' }}>mismatch</span>} · {o.reservation.readback.by}</div> : null}
                      </>) : <div className="muted">Not requested. Approved spare <span className="mono">{o.approvedSku}</span>.</div>}
                    </div>
                  </div>
                  <div className="panel">
                    <div className="panel-h"><Image size={14} /> Evidence</div>
                    <div className="panel-b row" style={{ gap: 10, alignItems: 'flex-start' }}>
                      <Shot label="Part tag" uri={o.evidence.partTag?.uri} note={o.evidence.partTag ? `Read ${o.evidence.partTag.read} ${o.evidence.partTag.matches ? '· matches' : '· MISMATCH'}` : 'Missing'} bad={o.evidence.partTag ? !o.evidence.partTag.matches : false} />
                      <Shot label="Completion" uri={o.evidence.completionPhoto?.uri} note={o.evidence.completionPhoto ? 'Attached' : 'Missing'} />
                    </div>
                  </div>
                </div>
                {o.closure ? <div className="panel panel-b row" style={{ borderColor: 'rgba(47,210,122,.4)' }}><ShieldCheck size={22} color="var(--ok)" weight="fill" /><div><div style={{ fontWeight: 650 }}>Closed · receipt <span className="mono">{o.closure.receiptId}</span></div><div className="muted" style={{ fontSize: 13 }}>Approved by {o.closure.by} at revision {o.closure.revision}, {new Date(o.closure.at).toLocaleString()}</div></div></div> : null}
              </div>
            ) : <div className="panel panel-b muted">Loading orders…</div>}
            <div className="panel">
              <div className="panel-h">Activity · {o?.id}<div className="grow" /><span className="faint" style={{ textTransform: 'none', letterSpacing: 0 }}>{(['live', 'web', 'enterprise'] as const).map(k => `${k} ${ov?.commandsByChannel[k] ?? 0}`).join(' · ')}</span></div>
              <div className="scroll" style={{ maxHeight: 'calc(100vh - 260px)' }}><AuditFeed events={o?.audit ?? []} /></div>
            </div>
          </div>
        )}
        <div className="faint" style={{ fontSize: 12, marginTop: 18 }}>{all.length} recorded actions across {list.length} orders · synthetic site data for the prototype</div>
      </div>
    </>
  );
}

function Shot({ label, uri, note, bad }: { label: string; uri?: string; note: string; bad?: boolean }) {
  return (
    <div className="col" style={{ gap: 6, flex: 1 }}>
      <div style={{ aspectRatio: '4/3', borderRadius: 9, overflow: 'hidden', background: 'var(--s2)', border: `1px solid ${bad ? 'var(--hold)' : 'var(--line)'}`, display: 'grid', placeItems: 'center' }}>
        {uri ? <img src={evidenceUrl(uri)} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span className="faint" style={{ fontSize: 12 }}>No photo</span>}
      </div>
      <div style={{ fontSize: 12 }}><b>{label}</b> <span className={bad ? '' : 'muted'} style={bad ? { color: 'var(--hold)' } : undefined}>{note}</span></div>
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
    <div style={{ borderTop: '1px solid var(--line)', padding: 12 }} className="col">
      <div className="label row" style={{ gap: 6 }}><Key size={12} /> Supervisor fallback (local)</div>
      <div className="faint" style={{ fontSize: 12 }}>The supervisor normally works in Gemini Enterprise. This panel exists for local testing.</div>
      <input className="input" style={{ height: 34 }} type="password" placeholder="Admin key" value={key} onChange={e => { setKey(e.target.value); sessionStorage.setItem('parallax.admin', e.target.value); }} />
      {key ? (<>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={() => void run('approve_closure')}>Approve closure</button>
          <button className="btn sm danger" onClick={() => void run('return_job', { reason })}>Return</button>
          <button className="btn sm ghost" onClick={() => void resetDemo(key).then(() => setMsg('Demo data reset.')).catch(e => setMsg((e as Error).message))}><ArrowCounterClockwise size={14} />Reset</button>
        </div>
        <input className="input" style={{ height: 32, fontSize: 12 }} value={reason} onChange={e => setReason(e.target.value)} />
      </>) : null}
      {msg ? <div style={{ fontSize: 12 }}>{msg}</div> : null}
    </div>
  );
}

function Handover({ orders, inv }: { orders: WorkOrder[]; inv: Inventory }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="muted">What the incoming shift needs: which asset was verified, which part went in, and what is still due, with the reason and the next step.</div>
      {orders.map(o => {
        const verified = o.confirmations.field === o.revision && o.confirmations.checker === o.revision;
        const changed = o.audit.filter(e => e.ok && e.revisionAfter !== e.revisionBefore).map(describe);
        return (
          <div key={o.id} className="panel">
            <div className="panel-h" style={{ textTransform: 'none', letterSpacing: 0, fontSize: 13 }}><span className="mono" style={{ color: 'var(--text)', fontWeight: 700 }}>{o.id}</span> {o.title}<div className="grow" /><StatusPill status={statusOf(o)} /></div>
            <div className="panel-b" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 16 }}>
              <div className="col" style={{ gap: 6 }}><span className="label">Verified asset</span>{verified || o.closure ? <Plate id={o.expectedAsset} size="md" state="good" /> : <span className="muted">Not yet verified{o.observations.field || o.observations.checker ? ` (field ${o.observations.field?.asset ?? '-'}, checker ${o.observations.checker?.asset ?? '-'})` : ''}</span>}</div>
              <div className="col" style={{ gap: 6 }}><span className="label">Part installed</span>{o.reservation?.state === 'consumed' ? <span><Plate id={o.reservation.sku} size="sm" /> <span className="muted">{inv[o.reservation.sku]?.name}</span></span> : o.reservation ? <span className="muted">{o.reservation.sku} {o.reservation.state.replaceAll('_', ' ')}</span> : <span className="muted">None yet</span>}</div>
              <div className="col" style={{ gap: 6 }}><span className="label">Still due</span>{o.closure ? <span style={{ color: 'var(--ok)' }}>Nothing. Closed, receipt <span className="mono">{o.closure.receiptId}</span></span> : o.holds.length ? o.holds.map((h, i) => <span key={i}><b>{h.message}</b> <span className="muted">Next: {h.nextStep}</span></span>) : <span className="muted">Continue: {statusOf(o).replaceAll('_', ' ')}</span>}</div>
            </div>
            {changed.length ? <div className="panel-b faint" style={{ paddingTop: 0, fontSize: 12 }}>Changes this shift: {changed.join(' · ')}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
