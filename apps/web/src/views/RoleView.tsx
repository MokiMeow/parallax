import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Barcode, Camera, CircleNotch, HandPalm, SignOut } from '@phosphor-icons/react';
import { Brand, Convergence, Holds, Plate, StatusPill, Steps, statusOf } from '../components/ui';
import { LivePanel, PhoneDock } from '../components/LivePanel';
import { Conversation } from '../components/Conversation';
import { Led } from '../components/instrument';
import { Coach } from '../components/Coach';
import { Partner } from '../components/Partner';
import { DEMO_NAMES, isDemoRole, joinDemo, joinErrorText } from '../lib/demo';
import { getOrder, loadSession, saveSession, sendCommand, subscribe, type Role } from '../lib/api';
import { ShiftStart } from '../components/ShiftStart';
import { useLive } from '../lib/useLive';

const ORDER = new URLSearchParams(location.search).get('order') ?? 'WO-1042';
const ROLE_TITLE: Record<string, string> = { field: 'Field technician', checker: 'Checker' };

const SCAN_NOTE = 'Scanning needs Chrome on Android. Type the tag instead.';
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } } }

export function RoleView({ role }: { role: Role }) {
  const session = loadSession();
  const valid = session && session.role === role;
  const live = useLive(valid ? session.token : undefined, ORDER);
  const { order, setOrder } = live;
  const video = useRef<HTMLVideoElement>(null);
  const [scanning, setScanning] = useState(false);
  const canScan = typeof window !== 'undefined' && !!window.BarcodeDetector;
  const [manual, setManual] = useState('');
  const [toast, setToast] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinErr, setJoinErr] = useState('');

  useEffect(() => { void getOrder(ORDER).then(setOrder).catch(() => undefined); return subscribe(o => { if (o.id === ORDER) setOrder(o); }); }, [setOrder]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 3200); return () => clearTimeout(t); } return undefined; }, [toast]);

  // QR scan fallback from the live camera (Chrome on Android supports BarcodeDetector).
  useEffect(() => {
    if (!scanning || !window.BarcodeDetector || !video.current) return undefined;
    const det = new window.BarcodeDetector({ formats: ['qr_code', 'code_128'] });
    const t = setInterval(async () => {
      const v = video.current; if (!v || !v.videoWidth) return;
      const codes = await det.detect(v).catch(() => []);
      const raw = codes[0]?.rawValue; if (!raw) return;
      const id = raw.replace(/^PARALLAX:/i, '').trim().toUpperCase();
      live.client.current?.scan(id); setScanning(false); setToast(`Scanned ${id}`);
    }, 350);
    return () => clearInterval(t);
  }, [scanning, live.client]);

  if (!valid) {
    return (<><div className="topbar"><Brand sub={ROLE_TITLE[role]} /></div><div className="page"><div className="panel panel-b join-card">
      <div className="join-t">Join the demo to continue</div>
      <p className="muted" style={{ margin: 0 }}>You are not in a crew yet. One tap joins as {isDemoRole(role) ? DEMO_NAMES[role] : 'a crew member'}, the {ROLE_TITLE[role]?.toLowerCase()}.</p>
      <button className="btn accent lg" disabled={joining} onClick={() => { setJoining(true); setJoinErr(''); void joinDemo(role as 'field' | 'checker').catch(e => { setJoinErr(joinErrorText(e)); setJoining(false); }); }}>
        {joining ? <CircleNotch size={16} className="spin" /> : null}Join the demo as {ROLE_TITLE[role]}{joining ? null : <ArrowRight size={16} />}
      </button>
      {joinErr ? <div role="alert" style={{ color: 'var(--hold-ink)', fontSize: 13 }}>{joinErr}</div> : null}
      <a className="join-alt" href="/#join">Use a different crew code</a>
    </div></div></>);
  }
  const mine = order?.observations[role as 'field' | 'checker']?.asset;
  const partnerRole = role === 'field' ? 'checker' : 'field';
  const partner = order?.observations[partnerRole]?.asset;
  const on = live.state === 'live' || live.state === 'connecting';

  return (
    <>
      <div className="topbar">
        <Brand sub={<><b>{ROLE_TITLE[role]}</b> · {session.displayName}</>} />
        <div className="grow" />
        {order ? <><span className="mono muted desk-only" style={{ fontSize: 13 }}>{order.id} · rev {order.revision}</span><StatusPill status={statusOf(order)} /></> : null}
        <button className="btn ghost sm" onClick={() => { live.stop(); saveSession(undefined); location.href = '/'; }} aria-label="Leave" title="Leave"><SignOut size={16} /></button>
      </div>
      <div className="page">
        {order ? (
          <div className="col" style={{ gap: 6, marginBottom: 14 }}>
            <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--display)' }}>{order.title}</div>
            <div className="muted">{order.task !== order.title ? `${order.task} · ` : ''}{order.site} · approved spare <span className="mono">{order.approvedSku}</span></div>
          </div>
        ) : null}
        {order?.holds.some(h => h.code === 'WORKER_HOLD') ? (
          <div className="hold-banner" role="alert">
            <HandPalm size={22} weight="fill" />
            <div className="grow col" style={{ gap: 2 }}>
              <b>Job on hold{live.stopped ? ': stopped by voice' : ''}</b>
              <span>{order.holds.find(h => h.code === 'WORKER_HOLD')?.message}</span>
              <span className="muted">{order.holds.some(h => h.code === 'WORKER_HOLD' && h.role === role) ? 'Only you can resume this job.' : 'The role that raised it must resume this job.'}</span>
            </div>
            {order.holds.some(h => h.code === 'WORKER_HOLD' && h.role === role) ? (
              <button className="btn" onClick={() => { void sendCommand(ORDER, 'resume', {}, order.revision, { token: session.token }).then(r => { setOrder(r.order); setToast(r.result.ok ? 'Job resumed' : r.result.message); }).catch(e => setToast((e as Error).message)); }}>Resume job</button>
            ) : null}
          </div>
        ) : null}
        {order?.holds.length ? <div className="phone-only" style={{ marginBottom: 12 }}><Holds holds={order.holds} /></div> : null}
        <div className="grid-role">
          <div className="col" style={{ gap: 14 }}>
            <div className="cam">
              <video ref={video} playsInline muted />
              {!on ? <div className="off">Camera starts with the session.<br />Hold the asset tag inside the frame.</div> : null}
              <div className="grid" />
              <div className="reticle"><i /><i /><i /><i /></div>
              <div className="top"><span>{ROLE_TITLE[role]?.toUpperCase()} · CAM 01</span><span>{order?.id ?? ''} · REV {order?.revision ?? '-'}</span></div>
              {live.vision && Date.now() - live.vision.at < 8000 ? (
                <div className={`vision ${live.vision.status}`} key={live.vision.at}>
                  <span className="label">Gemini read the tag</span>
                  <b className="mono">{live.vision.ids.join(', ') || (live.vision.status === 'unavailable' ? 'vision unavailable' : 'unreadable')}</b>
                  <span className="label">{live.vision.status === 'agrees' ? 'matches' : live.vision.status === 'disagrees' ? 'does not match, held' : ''}{live.vision.ms ? ` · ${(live.vision.ms / 1000).toFixed(1)} s` : ''}</span>
                </div>
              ) : null}
              <div className="hint"><span className="rec"><Led kind={on ? 'on' : 'off'} />{on ? 'Gemini sees 1 frame / s' : 'Camera off'}</span><span>{scanning ? 'Scanning for a label code' : 'Hold the tag steady in the frame'}</span></div>
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className="btn" disabled={!on || !canScan} title={canScan ? undefined : SCAN_NOTE} onClick={() => setScanning(s => !s)}><Barcode size={16} />{scanning ? 'Stop scan' : 'Scan label'}</button>
              {canScan ? null : <span className="faint" style={{ fontSize: 12 }}>{SCAN_NOTE}</span>}
              <a className="faint" style={{ fontSize: 12 }} href="/labels" target="_blank" rel="noopener">No tag nearby? Open the pump tags on another screen</a>
              <form className="row" style={{ flex: '1 1 280px' }} onSubmit={e => { e.preventDefault(); const id = manual.trim().toUpperCase(); if (id) { live.client.current?.scan(id); setManual(''); setToast(`Entered ${id}`); } }}>
                <input className="input grow mono" style={{ height: 36, minWidth: 0, flex: 1 }} value={manual} onChange={e => setManual(e.target.value)} placeholder="Or type the tag, e.g. B-12" disabled={!on} />
                <button className="btn" disabled={!on || !manual.trim()} type="submit">Enter</button>
              </form>
              <button className="btn" disabled={!on} onClick={() => live.client.current?.say('Please capture the evidence now: I am showing it to the camera.')}><Camera size={16} />Capture evidence</button>
            </div>
            {order ? (
              <div className="panel views-panel">
                <div className="panel-h">Two views, one asset</div>
                <div className="panel-b">
                  <div className="views3">
                    <div className="col" style={{ gap: 4 }}><span className="label">You see</span><Plate id={mine} size="lg" state={mine ? (mine === order.expectedAsset ? (order.confirmations[role as 'field'] === order.revision ? 'good' : undefined) : 'bad') : undefined} /></div>
                    <div className="col" style={{ gap: 4 }}><span className="label">{partnerRole === 'field' ? 'Field sees' : 'Checker sees'}</span><Plate id={partner} size="lg" state={partner ? (partner === order.expectedAsset ? undefined : 'bad') : undefined} /></div>
                    <div className="col" style={{ gap: 4 }}><span className="label">Order expects</span><Plate id={order.expectedAsset} size="lg" /></div>
                  </div>
                  <Steps o={order} />
                </div>
              </div>
            ) : null}
          </div>
          <div className="col" style={{ gap: 14 }}>
            {order ? <div className="desk-only"><Holds holds={order.holds} /></div> : null}
            {role === 'field' ? <Partner order={order} onOrder={setOrder} /> : null}
            <Coach />
            <ShiftStart live={live} startLive={() => void live.start(video.current ?? undefined)} />
            <LivePanel live={live} onStart={() => void live.start(video.current ?? undefined)} hint={`Say which tag you are at, e.g. "Main B-12 pe hoon". Correct yourself any time.`} />
            <Conversation orderId={ORDER} auth={{ token: session.token }} />
            {order ? <div className="panel desk-only"><div className="panel-h">Parallax</div><div className="panel-b"><Convergence o={order} compact /></div></div> : null}
          </div>
        </div>
      </div>
      <PhoneDock live={live} onStart={() => void live.start(video.current ?? undefined)} />
      {toast ? <div className="toast">{toast}</div> : null}
    </>
  );
}
