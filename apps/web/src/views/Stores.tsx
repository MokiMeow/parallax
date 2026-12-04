import { useEffect, useState } from 'react';
import { Ear, Package, SignOut } from '@phosphor-icons/react';
import { Brand, Holds, Plate, StatusPill, statusOf } from '../components/ui';
import { LivePanel, PhoneDock } from '../components/LivePanel';
import { Conversation } from '../components/Conversation';
import { getInventory, listOrders, loadSession, saveSession, subscribe, type Inventory, type WorkOrder } from '../lib/api';
import { useLive } from '../lib/useLive';

export function Stores() {
  const session = loadSession();
  const valid = session?.role === 'stores';
  const [orders, setOrders] = useState<Record<string, WorkOrder>>({});
  const [inv, setInv] = useState<Inventory>({});
  const pending = Object.values(orders).filter(o => o.reservation && ['proposed', 'held_for_review'].includes(o.reservation.state));
  const [focus, setFocus] = useState('WO-1042');
  const active = orders[focus] ?? pending[0];
  const live = useLive(valid ? session!.token : undefined, active?.id ?? focus);

  useEffect(() => {
    void listOrders().then(l => setOrders(Object.fromEntries(l.map(o => [o.id, o])))).catch(() => undefined);
    void getInventory().then(setInv).catch(() => undefined);
    return subscribe(o => setOrders(prev => ({ ...prev, [o.id]: o })), setInv);
  }, []);
  useEffect(() => { if (pending[0] && !orders[focus]?.reservation) setFocus(pending[0].id); }, [pending, orders, focus]);

  if (!valid) return (<><div className="topbar"><Brand sub="Stores" /></div><div className="page"><div className="panel panel-b">Please <a href="/">join as stores</a> first.</div></div></>);
  const r = active?.reservation;
  const item = r ? inv[r.sku] : undefined;
  const rb = r?.readback;

  return (
    <>
      <div className="topbar">
        <Brand sub={<><b>Stores</b> · {session!.displayName}</>} />
        <div className="grow" />
        <button className="btn ghost sm" onClick={() => { live.stop(); saveSession(undefined); location.href = '/'; }} aria-label="Leave" title="Leave"><SignOut size={16} /></button>
      </div>
      <div className="page">
        <div className="col" style={{ gap: 6, marginBottom: 14 }}>
          <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--display)' }}>Stores counter</div>
          <div className="muted">{active ? <>Issuing for <span className="mono">{active.id}</span> · {active.title}</> : 'Requests from the field land here once both workers confirm the asset.'}</div>
        </div>
        <div className="grid-role">
          <div className="col" style={{ gap: 14 }}>
            <div className="panel">
              <div className="panel-h"><Package size={14} /> Spare request {active ? <span className="mono" style={{ marginLeft: 4 }}>· {active.id}</span> : null}<div className="grow" />{active ? <StatusPill status={statusOf(active)} /> : null}</div>
              {r ? (
                <div className="panel-b col" style={{ gap: 16 }}>
                  <div className="row" style={{ gap: 18, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className="col" style={{ gap: 6 }}><span className="label">Read this aloud</span><Plate id={r.sku} size="lg" state={r.state === 'reserved' ? 'good' : undefined} /></div>
                    <div className="col" style={{ gap: 3 }}>
                      <div style={{ fontWeight: 600 }}>{item?.name ?? r.sku}</div>
                      <div className="muted">Fits <span className="mono">{item?.fits.join(', ')}</span> · order asset <span className="mono">{active.expectedAsset}</span></div>
                      <div className="muted">Available <b style={{ color: 'var(--text)' }}>{item ? item.onHand - item.reserved : '-'}</b> of {item?.onHand ?? '-'} on hand</div>
                    </div>
                  </div>
                  <div className="st-steps">
                    {(['Requested', 'Read back', 'Reserved'] as const).map((t, k) => {
                      const done = k === 0 || (k === 1 && Boolean(rb?.matched)) || (k === 2 && r.state === 'reserved');
                      const bad = k === 1 && rb && !rb.matched;
                      const now = !done && !bad && (k === 1 ? !rb : k === 2 && Boolean(rb?.matched));
                      return <span key={t} className={`st-step ${done ? 'done' : bad ? 'bad' : now ? 'now' : ''}`}><i />{t}</span>;
                    })}
                  </div>
                  <div className="row" style={{ gap: 10, padding: 12, borderRadius: 10, background: 'var(--s2)', border: `1px solid ${rb ? (rb.matched ? 'rgba(23,160,93,.3)' : 'rgba(229,72,77,.35)') : 'var(--line)'}` }}>
                    <Ear size={20} color={rb ? (rb.matched ? 'var(--ok)' : 'var(--hold)') : 'var(--muted)'} />
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>{!rb ? 'Waiting for readback' : rb.matched ? `Readback ${rb.sku} matches` : `Readback ${rb.sku} does not match ${r.sku}`}</div>
                      <div className="muted" style={{ fontSize: 13 }}>{r.state === 'reserved' ? 'One kit reserved for this order.' : r.state === 'held_for_review' ? 'Asset changed after reservation. Re-check before issuing.' : 'Say the SKU on screen, then say "reserve" to issue one kit.'}</div>
                    </div>
                    <span className={`pill ${r.state === 'reserved' ? 'ok' : r.state === 'held_for_review' ? 'hold' : 'live'}`}>{r.state.replaceAll('_', ' ')}</span>
                  </div>
                  <Holds holds={active.holds} />
                </div>
              ) : <div className="panel-b muted">No spare requested yet. Requests from the field appear here the moment both workers confirm the asset.</div>}
            </div>
            <div className="panel">
              <div className="panel-h">Inventory<span className="sub">· Unit 3 stores</span></div>
              <table className="tbl inv"><thead><tr><th>SKU</th><th>Item</th><th className="hide-sm">Fits</th><th className="hide-sm">Free</th><th style={{ textAlign: 'right' }} className="nowrap">On hand</th></tr></thead>
                <tbody>{Object.values(inv).map(i => {
                  const free = i.onHand - i.reserved;
                  return (
                    <tr key={i.sku} className={r?.sku === i.sku ? 'hi' : ''}>
                      <td><Plate id={i.sku} size="sm" state={r?.sku === i.sku && r.state === 'reserved' ? 'good' : undefined} /></td>
                      <td>{i.name}{r?.sku === i.sku ? <span className="faint" style={{ fontSize: 12 }}> · this order</span> : null}</td>
                      <td className="mono muted hide-sm">{i.fits.join(', ')}</td>
                      <td className="hide-sm">{i.onHand ? <span className="inv-bar" title={`${free} of ${i.onHand} free`}>{Array.from({ length: i.onHand }, (_, k) => <i key={k} className={k < free ? 'f' : 'r'} />)}</span> : <span className="pill plain">Out</span>}</td>
                      <td style={{ textAlign: 'right' }} className="mono nowrap">{free}<span className="faint"> / {i.onHand}</span></td>
                    </tr>
                  );
                })}</tbody></table>
            </div>
          </div>
          <div className="col" style={{ gap: 14 }}>
            <LivePanel live={live} onStart={() => void live.start()} hint='Read the SKU exactly as printed, e.g. "S K one two". Then say "reserve karo".' />
            <Conversation orderId={active?.id ?? focus} auth={{ token: session!.token }} />
          </div>
        </div>
      </div>
      <PhoneDock live={live} onStart={() => void live.start()} />
    </>
  );
}
