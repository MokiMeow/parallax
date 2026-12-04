import { useState, type ReactNode } from 'react';
import { ArrowRight, Binoculars, HardHat, Monitor, Package, ShieldCheck } from '@phosphor-icons/react';
import { Brand } from '../components/ui';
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
      <div className="topbar"><Brand /><div className="grow" /><a className="btn ghost sm" href="/labels">Print demo labels</a></div>
      <div className="page" style={{ maxWidth: 980, paddingTop: 48 }}>
        <div className="label" style={{ color: 'var(--accent)' }}>Unit 3 · Cooling water bay</div>
        <h1 style={{ fontSize: 40, lineHeight: 1.1, letterSpacing: '-0.02em', margin: '10px 0 10px', fontWeight: 700, maxWidth: 720 }}>Two people, one asset, one record.</h1>
        <p className="muted" style={{ fontSize: 16, maxWidth: 640, margin: 0 }}>
          Parallax listens to the crew in Hindi, English or both, checks what each of them sees against the work order, and carries the
          confirmed asset from the equipment to stores to the supervisor. Gemini proposes. The rules decide. People approve.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginTop: 32 }}>
          {ROLES.map(r => (
            <button key={r.role} className="panel" onClick={() => setPick(r)}
              style={{ textAlign: 'left', padding: 16, cursor: 'pointer', borderColor: pick?.role === r.role ? 'var(--accent)' : undefined, background: pick?.role === r.role ? 'var(--accent-soft)' : undefined, transition: 'border-color .15s, background .15s' }}>
              <div style={{ color: pick?.role === r.role ? 'var(--accent)' : 'var(--muted)' }}>{r.icon}</div>
              <div style={{ fontWeight: 650, marginTop: 12 }}>{r.title}</div>
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{r.body}</div>
            </button>
          ))}
        </div>
        {pick && pick.role !== 'board' ? (
          <div className="panel" style={{ marginTop: 16, padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 12, alignItems: 'end' }}>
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
