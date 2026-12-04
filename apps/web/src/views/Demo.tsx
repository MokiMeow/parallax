import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwise, ArrowLeft, ArrowRight, ArrowSquareOut, EyeSlash, Key, Pause, Play } from '@phosphor-icons/react';
import { getOrder, resetDemo, sendCommand, sessionKey, startSession, type SessionInfo } from '../lib/api';

/** Demo director: plays the real WO-1042 story (same steps as scripts/simulate.mjs) through the real HTTP API. */
const ORDER = 'WO-1042';
type Who = 'field' | 'checker' | 'stores' | 'admin';
type Pane = 'field' | 'board' | 'checker';
interface Call { who: Who; command: string; args?: Record<string, unknown>; upload?: boolean; expectBlocked?: boolean; anyResult?: boolean }
interface Beat { title: string; sub: string; pane?: Pane; calls: Call[]; reset?: boolean; link?: { href: string; label: string } }
const NAME: Record<Who, string> = { field: 'Ravi', checker: 'Anjali', stores: 'Imran', admin: 'Supervisor' };

const BEATS: Beat[] = [
  { title: 'Work order WO-1042, pump seal', sub: 'A fresh shift. Two workers, one control room, and rules that run in code.', pane: 'board', reset: true, calls: [] },
  { title: 'Ravi reads B-12. Anjali hears B-21.', sub: 'Two reads disagree, so the order is held. Nothing moves.', pane: 'board', calls: [
    { who: 'field', command: 'observe', args: { asset: 'B-12', source: 'speech+camera' }, anyResult: true },
    { who: 'checker', command: 'observe', args: { asset: 'B-21', source: 'speech+camera' }, anyResult: true } ] },
  { title: 'Anjali corrects herself. Both confirm B-12.', sub: 'The hold clears only after two matching reads and two confirmations.', pane: 'checker', calls: [
    { who: 'checker', command: 'observe', args: { asset: 'B-12', source: 'speech' }, anyResult: true },
    { who: 'field', command: 'confirm', args: { asset: 'B-12' }, anyResult: true },
    { who: 'checker', command: 'confirm', args: { asset: 'B-12' }, anyResult: true } ] },
  { title: 'Ravi asks for spare SK-21. Wrong part.', sub: 'The approved kit is SK-12. SK-21 is blocked, then SK-12 goes through.', pane: 'field', calls: [
    { who: 'field', command: 'propose_spare', args: { sku: 'SK-21' }, expectBlocked: true },
    { who: 'field', command: 'propose_spare', args: { sku: 'SK-12' } } ] },
  { title: 'Stores reads back the SKU', sub: 'Imran reads SK-21 and is blocked. SK-12 is reserved and the stock count drops by one.', pane: 'board', calls: [
    { who: 'stores', command: 'stores_readback', args: { sku: 'SK-21' }, expectBlocked: true },
    { who: 'stores', command: 'stores_readback', args: { sku: 'SK-12' } },
    { who: 'stores', command: 'stores_confirm' } ] },
  { title: 'Ravi works, tags the part, tries to submit', sub: 'The part tag matches SK-12. Submit is blocked because the completion photo is missing.', pane: 'field', calls: [
    { who: 'field', command: 'record_progress', args: { text: 'Old seal removed, shaft sleeve clean', kind: 'progress' } },
    { who: 'field', command: 'attach_evidence', args: { kind: 'part_tag', read: 'SK-12' }, upload: true },
    { who: 'field', command: 'submit_for_review', expectBlocked: true } ] },
  { title: 'Photo attached, job submitted', sub: 'The order moves to supervisor review with the evidence on record.', pane: 'field', calls: [
    { who: 'field', command: 'attach_evidence', args: { kind: 'completion_photo' }, upload: true },
    { who: 'field', command: 'submit_for_review' } ] },
  { title: 'The supervisor returns it', sub: 'The photo does not show the seal face. The job goes back with a reason.', pane: 'board', calls: [
    { who: 'admin', command: 'return_job', args: { reason: 'Photo does not show the seal face. Retake.' } } ] },
  { title: 'Anjali adds a clear photo', sub: 'The checker attaches the retake and resubmits.', pane: 'checker', calls: [
    { who: 'checker', command: 'attach_evidence', args: { kind: 'completion_photo' }, upload: true },
    { who: 'checker', command: 'submit_for_review' } ] },
  { title: 'Closure approved, once', sub: 'A second approve is a no-op. It returns the same receipt and changes nothing.', pane: 'board', calls: [
    { who: 'admin', command: 'approve_closure' },
    { who: 'admin', command: 'approve_closure', anyResult: true } ] },
  { title: 'Every step can be replayed from the log', sub: 'Open Replay on the control room and step through each decision the rules made.', pane: 'board', calls: [] },
  { title: 'The mistakes that never happened', sub: 'A report of every wrong asset, wrong part and missing proof that was stopped.', calls: [], link: { href: '/report', label: 'Open the report' } },
];

const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
function jpegBytes(): Uint8Array<ArrayBuffer> {
  const bin = atob(JPEG); const out = new Uint8Array(bin.length + 2);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  out[bin.length] = 0xff; out[bin.length + 1] = 0xd9; return out;
}
async function uploadEvidence(token: string): Promise<string> {
  const r = await fetch(`/api/orders/${ORDER}/evidence`, { method: 'POST', headers: { 'content-type': 'image/jpeg', authorization: `Bearer ${token}` }, body: jpegBytes() });
  const b = await r.json().catch(() => ({})) as { uri?: string; error?: string };
  if (!r.ok || !b.uri) throw new Error(b.error ?? `Evidence upload failed (${r.status})`);
  return b.uri;
}

interface Line { text: string; blocked: boolean }
const pad = (n: number) => String(n).padStart(2, '0');

export function Demo() {
  const [wide, setWide] = useState(() => window.innerWidth >= 1100);
  useEffect(() => { const on = () => setWide(window.innerWidth >= 1100); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const [crew, setCrew] = useState('parallax-demo');
  const [admin, setAdmin] = useState(() => sessionStorage.getItem('parallax.admin') ?? '');
  const [delay, setDelay] = useState(4);
  const [idx, setIdx] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [err, setErr] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [gen, setGen] = useState(0);
  const [ready, setReady] = useState(false);
  const tokens = useRef<Partial<Record<Who, string>>>({});
  const done = useRef(-1);
  const st = useRef({ idx, busy, crew, admin });
  st.current = { idx, busy, crew, admin };

  /** Create the three sessions, store two of them under the iframe seat keys, and (re)mount the iframes. */
  const join = useCallback(async () => {
    const { crew: c, admin: a } = st.current;
    const mk = (role: 'field' | 'checker' | 'stores', name: string): Promise<SessionInfo> => startSession(role, name, c);
    const [f, k, s] = await Promise.all([mk('field', 'Ravi'), mk('checker', 'Anjali'), mk('stores', 'Imran')]);
    tokens.current = { field: f.token, checker: k.token, stores: s.token };
    sessionStorage.setItem(sessionKey('field'), JSON.stringify(f));
    sessionStorage.setItem(sessionKey('checker'), JSON.stringify(k));
    if (a) sessionStorage.setItem('parallax.admin', a);
    setGen(g => g + 1); setReady(true);
  }, []);

  useEffect(() => { void join().catch(e => setErr((e as Error).message)); }, [join]);

  const reset = useCallback(async (): Promise<void> => {
    setErr(''); setLines([]);
    if (!st.current.admin) { setErr('Enter the admin key to reset.'); return; }
    setBusy(true);
    try {
      sessionStorage.setItem('parallax.admin', st.current.admin);
      await resetDemo(st.current.admin);
      await join();
      done.current = -1; setIdx(-1); setAuto(false);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }, [join]);

  const run = useCallback(async (n: number) => {
    const beat = BEATS[n]; if (!beat) return;
    setErr(''); setLines([]); setBusy(true); setIdx(n);
    try {
      if (beat.reset) {
        if (!st.current.admin) throw new Error('Enter the admin key to reset.');
        sessionStorage.setItem('parallax.admin', st.current.admin);
        await resetDemo(st.current.admin); await join();
      }
      for (const c of beat.calls) {
        const order = await getOrder(ORDER);
        const args = { ...(c.args ?? {}) };
        if (c.upload) { const t = tokens.current[c.who]; if (!t) throw new Error(`No session for ${NAME[c.who]}.`); args.uri = await uploadEvidence(t); }
        const auth = c.who === 'admin' ? { adminKey: st.current.admin } : { token: tokens.current[c.who] };
        const r = await sendCommand(ORDER, c.command, args, order.revision, auth);
        const blocked = !r.result.ok;
        setLines(l => [...l, { text: `${NAME[c.who]} ${c.command.replace(/_/g, ' ')}: ${r.result.code}. ${r.result.message}`, blocked }]);
        if (!c.anyResult && blocked !== !!c.expectBlocked) throw new Error(`Unexpected result for ${c.command}: ${r.result.code}. ${r.result.message}`);
      }
      done.current = Math.max(done.current, n);
    } catch (e) { setErr((e as Error).message); setAuto(false); } finally { setBusy(false); }
  }, [join]);

  const next = useCallback(() => {
    const { idx: i, busy: b } = st.current; if (b || i + 1 >= BEATS.length) { setAuto(false); return; }
    if (i + 1 <= done.current) { setIdx(i + 1); setLines([]); setErr(''); return; }
    void run(i + 1);
  }, [run]);
  const prev = useCallback(() => { if (st.current.busy) return; setIdx(i => Math.max(-1, i - 1)); setLines([]); setErr(''); }, []);

  useEffect(() => {
    if (!auto || busy) return undefined;
    if (idx + 1 >= BEATS.length) { setAuto(false); return undefined; }
    const t = setTimeout(next, Math.max(1, delay) * 1000);
    return () => clearTimeout(t);
  }, [auto, busy, idx, delay, next]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement; if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
      if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'r' || e.key === 'R') void reset();
      else if (e.key === 'h' || e.key === 'H') setHidden(h => !h);
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, reset]);

  const beat = idx >= 0 ? BEATS[idx] : undefined;
  const spot = beat?.pane;
  const cls = (p: Pane) => `dm-pane ${p}${spot ? (spot === p ? ' on' : ' dim') : ''}`;
  const src = (p: Pane) => `/${p}?seat=${p}`;

  if (!wide) return (
    <div className="dm-narrow">
      <div>The demo director is built for a desktop screen, at least 1100 px wide.</div>
      <a className="btn sm" href="/board"><ArrowLeft size={14} />Back to the board</a>
    </div>
  );

  return (
    <div className="dm">
      {hidden ? null : (
        <div className="dm-bar">
          <strong style={{ color: 'var(--display)' }}>Demo director</strong>
          <label className="row muted" style={{ gap: 6 }}>Crew code<input className="input" style={{ height: 32, width: 140 }} value={crew} onChange={e => setCrew(e.target.value)} /></label>
          <label className="row muted" style={{ gap: 6 }}><Key size={14} />Admin key<input className="input" style={{ height: 32, width: 130 }} type="password" value={admin} onChange={e => setAdmin(e.target.value)} /></label>
          <button className="btn sm" onClick={() => void join().catch(e => setErr((e as Error).message))} disabled={busy}>Join seats</button>
          <div className="grow" />
          <label className="row muted" style={{ gap: 6 }}>Delay (s)<input className="input" style={{ height: 32, width: 62 }} type="number" min={1} value={delay} onChange={e => setDelay(Number(e.target.value))} /></label>
          <button className="btn sm" onClick={() => void reset()} disabled={busy}><ArrowCounterClockwise size={14} />Reset</button>
          <button className="btn sm" onClick={prev} disabled={busy || idx < 0}><ArrowLeft size={14} />Previous</button>
          <button className="btn sm accent" onClick={next} disabled={busy || idx + 1 >= BEATS.length}>Next<ArrowRight size={14} /></button>
          <button className="btn sm" aria-pressed={auto} onClick={() => setAuto(a => !a)}>{auto ? <Pause size={14} /> : <Play size={14} />}{auto ? 'Stop auto' : 'Auto play'}</button>
          <button className="btn sm ghost" onClick={() => setHidden(true)}><EyeSlash size={14} />Hide (H)</button>
        </div>
      )}
      <div className="dm-panes">
        <div className={cls('field')}><div className="dm-tag">Ravi, field</div><div className="dm-phone">{ready ? <iframe key={`f${gen}`} title="Field phone" src={src('field')} /> : null}</div></div>
        <div className={cls('board')}><div className="dm-tag">Control room</div><div className="dm-screen">{ready ? <iframe key={`b${gen}`} title="Control room" src={src('board')} /> : null}</div></div>
        <div className={cls('checker')}><div className="dm-tag">Anjali, checker</div><div className="dm-phone">{ready ? <iframe key={`c${gen}`} title="Checker phone" src={src('checker')} /> : null}</div></div>
      </div>
      <div className="dm-cap panel" aria-live="polite">
        <div className="dm-cap-main">
          <div className="dm-count mono">{pad(Math.max(idx + 1, 0))} / {pad(BEATS.length)}</div>
          <div className="dm-text">
            {err ? <div className="dm-title" style={{ color: 'var(--hold-ink)' }}>{err}</div>
              : <div className="dm-title" key={idx}>{beat ? beat.title : 'Ready. Press Space to start.'}</div>}
            {err ? null : <div className="dm-sub muted" key={`s${idx}`}>{beat ? beat.sub : 'The panes are three real, joined sessions. Nothing here is mocked.'}</div>}
            {lines.length ? <div className="dm-lines">{lines.map((l, i) => <span key={i} className={`pill plain${l.blocked ? ' hold' : ''}`} title={l.text}>{l.text}</span>)}</div> : null}
          </div>
          {beat?.link ? <a className="btn accent" href={beat.link.href}>{beat.link.label}<ArrowSquareOut size={14} /></a> : null}
        </div>
        <div className="dm-prog"><i style={{ transform: `scaleX(${(idx + 1) / BEATS.length})` }} /></div>
      </div>
    </div>
  );
}
