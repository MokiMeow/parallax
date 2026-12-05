import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowClockwise, Check, Eye } from '@phosphor-icons/react';
import { demoPartnerEnabled, partnerAct, type Result, type WorkOrder } from '../lib/api';

type Mode = 'auto' | 'manual';
type Tag = 'B-12' | 'B-21';
interface Line { id: number; text: string; caption?: string; at: string }

const MODE_KEY = 'parallax.partner.mode';
const MISREAD_KEY = 'parallax.partner.misread';
const STEP_MS = 1500;
const MISREAD_NOTE = 'Scripted misread, so you can see Parallax catch it.';

const clock = () => new Date().toLocaleTimeString('en-IN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' });
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const readMode = (): Mode => { try { return localStorage.getItem(MODE_KEY) === 'manual' ? 'manual' : 'auto'; } catch { return 'auto'; } };
const misreadDone = () => { try { return sessionStorage.getItem(MISREAD_KEY) === '1'; } catch { return false; } };
const markMisread = () => { try { sessionStorage.setItem(MISREAD_KEY, '1'); } catch { /* ignore */ } };

/** Shown only when the server runs the demo partner. Asked once, cached. */
export function Partner({ order, onOrder }: { order: WorkOrder | undefined; onOrder: (o: WorkOrder) => void }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => { let on = true; void demoPartnerEnabled().then(v => { if (on) setEnabled(v); }); return () => { on = false; }; }, []);
  return enabled ? <PartnerCard order={order} onOrder={onOrder} /> : null;
}

function PartnerCard({ order, onOrder }: { order: WorkOrder | undefined; onOrder: (o: WorkOrder) => void }) {
  const [mode, setMode] = useState<Mode>(readMode);
  const [lines, setLines] = useState<Line[]>([]);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const gen = useRef(0);
  const inflight = useRef(false);
  const attempted = useRef(new Set<string>());
  const seq = useRef(0);

  const f = order?.observations.field;
  const c = order?.observations.checker;
  const demoReading = c?.by === 'demo-partner' ? c : undefined;
  const real = !!order && ((!!c && c.by !== 'demo-partner') || order.audit.some(e => e.ok && e.actor.role === 'checker' && e.actor.via !== 'demo' && e.command === 'confirm' && e.revisionAfter === order.revision));
  const mismatch = !!order?.holds.some(h => h.code === 'ASSET_MISMATCH');
  const confirmed = !!order && order.confirmations.checker === order.revision && !!demoReading;

  const say = useCallback((text: string, caption?: string) => {
    setLines(l => [...l, { id: ++seq.current, text, ...(caption ? { caption } : {}), at: clock() }].slice(-12));
  }, []);
  const cancel = useCallback(() => { gen.current++; inflight.current = false; attempted.current.clear(); setBusy(false); setTyping(false); }, []);

  const setModeSaved = (m: Mode) => { setMode(m); setError(''); try { localStorage.setItem(MODE_KEY, m); } catch { /* ignore */ } };
  // Stop whatever Anjali is doing when the mode flips, a real checker arrives, or the card leaves the page.
  useEffect(() => () => cancel(), [mode, real, cancel]);

  const failure = (e: unknown, r?: Result) => setError(r && !r.ok ? r.message : e instanceof Error ? e.message : 'That did not go through.');

  /** One scripted Anjali action: optional typing steps, then the real call. Ignores results if cancelled meanwhile. */
  const start = useCallback((steps: string[], call: () => ReturnType<typeof partnerAct>, done: (r: Result) => void, key?: string) => {
    if (inflight.current) return;
    inflight.current = true; setBusy(true); setError('');
    if (key) attempted.current.add(key);
    const token = gen.current; const alive = () => token === gen.current;
    void (async () => {
      try {
        for (const s of steps) { if (s) say(s); setTyping(true); await sleep(STEP_MS); if (!alive()) return; }
        setTyping(false);
        const r = await call();
        if (!alive()) return;
        onOrder(r.order);
        if (r.result.ok) done(r.result); else failure(undefined, r.result);
      } catch (e) { if (alive()) failure(e); }
      finally { if (alive()) { inflight.current = false; setBusy(false); setTyping(false); } }
    })();
  }, [say, onOrder]);

  const read = (asset: Tag, steps: string[], line: string, caption?: string, key?: string) =>
    start(steps, () => partnerAct({ action: 'read', asset }), () => { say(line, caption); if (caption === MISREAD_NOTE) markMisread(); }, key);
  const confirm = (steps: string[], key?: string) => start(steps, () => partnerAct({ action: 'confirm' }), () => say('Confirmed from my side.'), key);

  // Auto mode: Anjali reacts to the live order.
  useEffect(() => {
    if (mode !== 'auto' || !order || real || order.closure || busy || inflight.current) return;
    const rev = order.revision;
    if (f && !c) {
      const key = `read:${rev}:${f.at}`; if (attempted.current.has(key)) return;
      const wrongOnPurpose = f.asset === 'B-12' && !misreadDone();
      read(wrongOnPurpose ? 'B-21' : 'B-12', ['Walking to the pump...', 'Reading the tag...'], wrongOnPurpose ? 'Tag says B-21.' : 'Tag says B-12.',
        wrongOnPurpose ? MISREAD_NOTE : f.asset === 'B-21' ? 'Anjali read the real tag.' : undefined, key);
    } else if (f && c && c.asset === f.asset && c.asset === order.expectedAsset && order.confirmations.checker !== rev && !order.holds.length) {
      const key = `confirm:${rev}:${c.at}`; if (attempted.current.has(key)) return;
      confirm([''], key);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, order, real, busy, nonce]);

  const lookAgain = () => read('B-12', ['Checking again, the paint is worn...'], 'Sorry, it is B-12.');
  const showLookAgain = mode === 'auto' && !real && mismatch && !!demoReading && demoReading.asset !== order?.expectedAsset;

  const manual = (kind: 'b12' | 'b21' | 'confirm') => {
    if (kind === 'confirm') confirm([]); else if (kind === 'b12') read('B-12', [], 'Tag says B-12.'); else read('B-21', [], 'Tag says B-21.');
  };

  const visible = lines.slice(-5);
  const diff = !!f && !!demoReading && demoReading.asset !== f.asset;

  return (
    <section className="panel partner" aria-label="Demo partner">
      <div className="pt-h">
        <span className="pt-av" aria-hidden="true">A</span>
        <div className="col pt-who">
          <span className="pt-t">Demo partner</span>
          <span className="muted pt-sub">Anjali, checker</span>
        </div>
        <span className="pill plain pt-pill">Simulated</span>
      </div>
      <p className="muted pt-lead">No second phone? Anjali checks the same job from her side, through the same rules.</p>

      <div className="tabs pt-mode" role="group" aria-label="How Anjali acts">
        <button type="button" className={`tab ${mode === 'auto' ? 'on' : ''}`} aria-pressed={mode === 'auto'} onClick={() => setModeSaved('auto')}>Auto</button>
        <button type="button" className={`tab ${mode === 'manual' ? 'on' : ''}`} aria-pressed={mode === 'manual'} onClick={() => setModeSaved('manual')}>Manual</button>
      </div>

      <ol className="pt-log" aria-live="polite" aria-label="Anjali's messages">
        {visible.length === 0 && !typing ? <li className="pt-empty muted">{real ? 'Waiting.' : confirmed ? 'Anjali has read the tag and confirmed.' : demoReading ? `Anjali has read the tag: ${demoReading.asset}.` : mode === 'auto' ? 'Anjali starts once you report a tag.' : 'Choose what Anjali does.'}</li> : null}
        {visible.map(l => (
          <li key={l.id} className="pt-msg">
            <div className="pt-bub"><span><b>Anjali:</b> {l.text}</span><time className="pt-time mono faint">{l.at}</time></div>
            {l.caption ? <span className="pt-cap">{l.caption}</span> : null}
          </li>
        ))}
        {typing ? <li className="pt-msg"><div className="pt-bub pt-typing"><span className="pt-sr">Anjali is typing</span><i /><i /><i /></div></li> : null}
      </ol>

      {demoReading || confirmed ? (
        <div className="pt-chips">
          {demoReading ? <span className={`chip mono ${diff ? 'hold' : ''}`}>Her reading: {demoReading.asset}</span> : null}
          {confirmed ? <span className="chip ok">Confirmed</span> : null}
        </div>
      ) : null}

      {real ? (
        <div className="pt-real" role="status">A real checker joined, Anjali steps aside.</div>
      ) : mode === 'auto' ? (
        showLookAgain ? <button type="button" className="btn accent pt-btn pt-wide" disabled={busy} onClick={lookAgain}><Eye size={16} />Ask Anjali to look again</button> : null
      ) : (
        <div className="pt-actions">
          <button type="button" className="btn pt-btn" disabled={busy} onClick={() => manual('b12')}>Reads B-12</button>
          <button type="button" className="btn pt-btn" disabled={busy} onClick={() => manual('b21')}>Reads B-21</button>
          <button type="button" className="btn pt-btn" disabled={busy || !demoReading} onClick={() => manual('confirm')}><Check size={15} />Confirms</button>
        </div>
      )}

      {error ? (
        <div className="pt-err" role="alert">
          <span>{error}</span>
          {mode === 'auto' ? <button type="button" className="btn sm ghost" onClick={() => { attempted.current.clear(); setError(''); setNonce(n => n + 1); }}><ArrowClockwise size={14} />Try again</button> : null}
        </div>
      ) : null}
    </section>
  );
}
