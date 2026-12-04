import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Binoculars, HardHat, Monitor, Package, ShieldCheck } from '@phosphor-icons/react';
import { Brand, Plate } from '../components/ui';
import { Clock, Led } from '../components/instrument';
import { saveSession, startSession, type Role } from '../lib/api';

const ROLES: { role: Role | 'board'; title: string; body: string; icon: ReactNode; path: string }[] = [
  { role: 'field', title: 'Field technician', body: 'Phone at the equipment. Talk, show tags, record work.', icon: <HardHat size={22} />, path: '/field' },
  { role: 'checker', title: 'Checker', body: 'Second pair of eyes. Independent tag check.', icon: <Binoculars size={22} />, path: '/checker' },
  { role: 'stores', title: 'Stores', body: 'Read back the exact SKU, then issue one kit.', icon: <Package size={22} />, path: '/stores' },
  { role: 'board', title: 'Control room', body: 'Every order, hold, handover and latency, live.', icon: <Monitor size={22} />, path: '/board' },
];

export function Join() {
  const [pick, setPick] = useState<(typeof ROLES)[number] | null>(null);
  const [name, setName] = useState(localStorage.getItem('parallax.name') ?? '');
  const [code, setCode] = useState(localStorage.getItem('parallax.crew') ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!pick) return;
    if (pick.role === 'board') { location.href = pick.path; return; }
    setBusy(true); setErr('');
    try {
      const s = await startSession(pick.role, name.trim() || 'Crew', code);
      localStorage.setItem('parallax.name', name.trim()); localStorage.setItem('parallax.crew', code);
      saveSession(s);
      location.href = pick.path;
    } catch (e) { setErr((e as Error).message === 'Authentication required.' ? 'Crew code not accepted.' : (e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="topbar"><Brand /><div className="grow" /><Clock /><a className="btn ghost sm" href="/proof">How it decides</a><a className="btn ghost sm desk-only" href="/labels">Labels</a></div>
      <div className="page" style={{ maxWidth: 980, paddingTop: 48 }}>
        <div className="label row" style={{ gap: 8 }}><Led kind="on" />Unit 3 · Cooling water bay · shift A</div>
        <h1 style={{ fontSize: 52, lineHeight: 1.02, letterSpacing: '-0.035em', margin: '16px 0 14px', fontWeight: 600, maxWidth: 760, color: 'var(--display)' }}>Two people, one asset,<br />one record.</h1>
        <p className="muted" style={{ fontSize: 16, maxWidth: 620, margin: 0 }}>
          Parallax listens to the crew in Hindi, English or both, checks what each of them sees against the work order, and carries the
          confirmed asset from the equipment to stores to the supervisor. Gemini proposes. The rules decide. People approve.
        </p>
        <Readout />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginTop: 14 }}>
          {ROLES.map((r, i) => (
            <button key={r.role} className={`role-card scan ${pick?.role === r.role ? 'on' : ''}`} onClick={() => setPick(r)}>
              <div className="row"><div style={{ color: pick?.role === r.role ? '#fff' : 'var(--muted)' }}>{r.icon}</div><div className="grow" /><span className="num">0{i + 1}</span></div>
              <div style={{ fontWeight: 600, marginTop: 16, color: 'var(--display)' }}>{r.title}</div>
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{r.body}</div>
            </button>
          ))}
        </div>
        {pick && pick.role !== 'board' ? (
          <div className="panel" style={{ marginTop: 10, padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 12, alignItems: 'end' }}>
            <label className="field"><span className="label">Your name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Ravi" autoFocus /></label>
            <label className="field"><span className="label">Crew code</span><input className="input" type="password" value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go(); }} /></label>
            <button className="btn primary lg" disabled={busy || !code} onClick={() => void go()}>Join as {pick.title.toLowerCase()} <ArrowRight size={16} /></button>
            {err ? <div style={{ gridColumn: '1 / -1', color: 'var(--hold)' }}>{err}</div> : null}
          </div>
        ) : pick?.role === 'board' ? (
          <div style={{ marginTop: 16 }}><button className="btn primary lg" onClick={() => void go()}>Open control room <ArrowRight size={16} /></button></div>
        ) : null}
        <div className="row muted" style={{ marginTop: 40, fontSize: 13 }}>
          <ShieldCheck size={16} /> Supervisor approvals happen in Gemini Enterprise. Site staff keep authority over permits and work release.
        </div>
      </div>
    </>
  );
}

/** The idea in one glance: two crews read two tags; Parallax holds until both lines of sight meet the order. Loops through the WO-1042 story. */
function Readout() {
  const frames = [
    { f: 'B-12', c: 'B-21', say: 'Checker reads B-21. Order expects B-12.', hold: true },
    { f: 'B-12', c: 'B-12', say: '"Ruko, B-12 hai, B-21 nahi." Correction heard.', hold: false },
    { f: 'B-12', c: 'B-12', say: 'Both confirmed at the same revision. Stores may issue SK-12.', hold: false, ok: true },
  ];
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI(x => (x + 1) % frames.length), 2600); return () => clearInterval(t); }, [frames.length]);
  const fr = frames[i] ?? frames[0]!;
  return (
    <div className="panel scan" style={{ marginTop: 34, padding: '22px 22px 18px' }}>
      <span className="corner">WO-1042 · REPLAY</span>
      <div className="matrix-hero">
        <div className="col" style={{ gap: 6 }}><span className="label">Field sees</span><Plate id={fr.f} size="lg" state={fr.ok ? 'good' : undefined} /></div>
        <div className="col" style={{ gap: 6 }}><span className="label">Checker sees</span><Plate id={fr.c} size="lg" state={fr.hold ? 'bad' : fr.ok ? 'good' : undefined} /></div>
        <div className="col" style={{ gap: 6 }}><span className="label">Order expects</span><Plate id="B-12" size="lg" state={fr.ok ? 'good' : undefined} /></div>
        <div className="grow col" style={{ gap: 8, minWidth: 240 }}>
          <span className={`pill ${fr.hold ? 'hold' : fr.ok ? 'ok' : 'live'}`} style={{ alignSelf: 'flex-start' }}>{fr.hold ? 'Hold · asset mismatch' : fr.ok ? 'Verified' : 'Re-checking'}</span>
          <div key={i} style={{ fontSize: 15, color: 'var(--display)', animation: 'enter .4s var(--out)' }}>{fr.say}</div>
        </div>
      </div>
    </div>
  );
}
