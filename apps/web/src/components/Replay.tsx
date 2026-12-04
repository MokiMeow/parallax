import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CaretLeft, CaretRight, FilmStrip, Pause, Play, SealCheck, WarningCircle, X } from '@phosphor-icons/react';
import { CMD_ICON, Convergence, GOOD, Plate, ROLE_LABEL, Steps, TOOL, VIA_LABEL, describe } from './ui';
import { getReplay, type AuditEvent, type Replay, type ReplayFrame, type ReplayState, type WorkOrder } from '../lib/api';

const at = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' });
const argsText = (a: Record<string, unknown>) => { const s = JSON.stringify(a); return s === '{}' ? '' : s; };

/** The compact replay state is shaped like an order so the live Convergence and Steps views can draw it. */
function asOrder(r: Replay, s: ReplayState): WorkOrder {
  return { id: r.orderId, title: r.title, site: '', task: r.title, expectedAsset: s.expectedAsset, approvedSku: s.approvedSku, revision: s.revision, observations: s.observations, confirmations: s.confirmations, notes: [], evidence: s.evidence, holds: s.holds, audit: [], ...(s.reservation ? { reservation: s.reservation } : {}), ...(s.review ? { review: s.review } : {}), ...(s.closure ? { closure: s.closure } : {}) };
}
const asEvent = (f: ReplayFrame): AuditEvent => ({ ...f, idempotencyKey: '', holdChanges: f.holdChanges ?? undefined });

/** Black box: scrub through the order as the rules saw it, one logged command at a time. */
export function ReplayPanel({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [data, setData] = useState<Replay | undefined>();
  const [err, setErr] = useState('');
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true; setData(undefined); setErr(''); setI(0); setPlaying(false);
    getReplay(orderId).then(d => { if (live) { setData(d); setI(d.frames.length); } }).catch(e => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, [orderId]);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, [data]);
  const n = data?.frames.length ?? 0;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI(p => { if (p >= n) { setPlaying(false); return p; } return p + 1; }), 1000);
    return () => clearInterval(t);
  }, [playing, n]);

  const frame = data && i > 0 ? data.frames[i - 1] : undefined;
  const state = data ? (frame?.state ?? data.initial) : undefined;
  const order = useMemo(() => (data && state ? asOrder(data, state) : undefined), [data, state]);
  const go = (v: number) => { setPlaying(false); setI(Math.max(0, Math.min(n, v))); };
  const toggle = () => { if (i >= n) setI(0); setPlaying(p => !p); };
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); } else if (e.key === 'Escape') onClose();
  };

  return (
    <section className="panel rp" ref={box} tabIndex={-1} onKeyDown={onKey} aria-label="Black box replay">
      <div className="panel-h" style={{ flexWrap: 'wrap', rowGap: 8 }}>
        <FilmStrip size={15} />Black box replay<span className="sub hide-sm">· the order as the rules saw it</span><div className="grow" />
        {data ? <span className={`pill plain ${data.matches ? 'ok' : 'hold'}`} title="The log was run again through the same rules from the seed order and the result compared with the stored order.">{data.matches ? <SealCheck size={13} weight="fill" /> : <WarningCircle size={13} weight="fill" />}{data.matches ? 'Re-derived from the log: matches' : 'Re-derived from the log: does not match'}</span> : null}
        <button className="icon-btn" aria-label="Close replay" title="Close replay" onClick={onClose}><X size={15} /></button>
      </div>
      {err ? <div className="panel-b" style={{ color: 'var(--hold-ink)', fontSize: 13 }}>{err}</div> : !data || !state || !order ? <div className="panel-b muted">Loading the record…</div> : n === 0 ? <div className="panel-b muted">Nothing has been logged for this order yet.</div> : (
        <div className="panel-b col" style={{ gap: 16 }}>
          <div className="rp-bar">
            <div className="row" style={{ gap: 4 }}>
              <button className="icon-btn" aria-label="Step back" title="Step back (left arrow)" disabled={i === 0} onClick={() => go(i - 1)}><CaretLeft size={15} weight="bold" /></button>
              <button className="icon-btn rp-play" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={14} weight="fill" /> : <Play size={14} weight="fill" />}</button>
              <button className="icon-btn" aria-label="Step forward" title="Step forward (right arrow)" disabled={i === n} onClick={() => go(i + 1)}><CaretRight size={15} weight="bold" /></button>
            </div>
            <input className="rp-range" type="range" min={0} max={n} step={1} value={i} aria-label="Replay position" aria-valuetext={`Step ${i} of ${n}`} style={{ ['--p' as string]: `${(i / n) * 100}%` }} onChange={e => { setPlaying(false); setI(Number(e.target.value)); }} />
            <span className="mono faint nowrap" style={{ fontSize: 12 }}>{i} / {n}</span>
          </div>
          <div className="rp-ticks" role="group" aria-label="Logged commands">
            {data.frames.map((f, k) => <button key={f.seq} className={`rp-tick ${f.ok ? '' : 'bad'} ${k + 1 === i ? 'on' : ''}`} aria-label={`Step ${k + 1}: ${f.command}, ${f.ok ? 'accepted' : `blocked, ${f.code}`}`} title={`${k + 1}. ${f.command}${f.ok ? '' : ` (${f.code})`}`} onClick={() => go(k + 1)} />)}
          </div>

          <div className="rp-grid">
            <div className="rp-ev" key={i}>
              {frame ? <EventCard f={frame} /> : (
                <div className="col" style={{ gap: 6 }}>
                  <div className="label">Start</div>
                  <div className="ink" style={{ fontWeight: 500 }}>The order as it was created</div>
                  <div className="muted" style={{ fontSize: 13 }}>Nothing has been asked yet. Press play or step forward to follow the {n} logged commands.</div>
                </div>
              )}
            </div>
            <div className="rp-state col" style={{ gap: 14 }}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="label">State at this moment</span><div className="grow" /><span className="chip mono">rev {state.revision}</span>
                {state.reservation ? <span className="row" style={{ gap: 6 }}><Plate id={state.reservation.sku} size="sm" state={state.reservation.state === 'reserved' || state.reservation.state === 'consumed' ? 'good' : undefined} /><span className="chip">{state.reservation.state.replaceAll('_', ' ')}</span></span> : null}
                {state.closure ? <span className="chip ok mono">{state.closure.receiptId}</span> : null}
              </div>
              <Convergence o={order} compact />
              <Steps o={order} />
              {state.holds.length ? <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{state.holds.map((h, k) => <span key={`${h.code}-${k}`} className="chip hold mono" title={h.message}>{h.code}</span>)}</div> : null}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function EventCard({ f }: { f: ReplayFrame }) {
  const confirmed = f.ok && GOOD.has(f.command) && f.code === 'OK';
  const added = f.holdChanges?.added ?? []; const cleared = f.holdChanges?.cleared ?? [];
  const ai = f.actor.via === 'live' || f.actor.via === 'enterprise';
  const args = argsText(f.args);
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="rp-ico">{CMD_ICON[f.command]}</span>
        <span className="ink" style={{ fontWeight: 500 }}>{describe(asEvent(f))}</span>
        <div className="grow" /><span className="mono faint" style={{ fontSize: 12 }}>{at(f.at)} IST</span>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="chip">{f.actor.displayName} · {ROLE_LABEL[f.actor.role] ?? f.actor.role}</span>
        <span className="chip">{VIA_LABEL[f.actor.via] ?? f.actor.via}</span>
        <span className="chip mono">rev {f.revisionBefore}{f.revisionAfter !== f.revisionBefore ? ` → ${f.revisionAfter}` : ''}</span>
      </div>
      <div className="rp-code mono"><span className={ai ? 'tool' : ''}>{ai ? TOOL[f.command] ?? f.command : f.command}</span>{args ? <span className="a">{args}</span> : null}</div>
      <div className={`rp-verdict ${f.ok ? (confirmed ? 'ok' : '') : 'bad'}`}>
        <div className="row" style={{ gap: 7 }}>
          {f.ok ? (confirmed ? <SealCheck size={16} weight="fill" /> : <span className="led" />) : <WarningCircle size={16} weight="fill" />}
          <b>{f.ok ? (confirmed ? 'Confirmed' : f.code === 'DUPLICATE' ? 'Accepted, no change' : 'Accepted') : `Blocked · ${f.code}`}</b>
        </div>
        <div className="m">{f.message}</div>
        {added.length || cleared.length ? <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>{added.map(c => <span key={`a${c}`} className="chip hold mono">hold raised: {c}</span>)}{cleared.map(c => <span key={`c${c}`} className="chip mono">hold cleared: {c}</span>)}</div> : null}
      </div>
      {!f.consistent ? <div className="row" style={{ color: 'var(--hold-ink)', fontSize: 12.5, gap: 6 }}><WarningCircle size={14} />This step did not re-run to the same result as the log.</div> : null}
    </div>
  );
}
