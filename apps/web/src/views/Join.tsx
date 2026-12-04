import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Binoculars, CheckCircle, Ear, Eye, HardHat, Monitor, Package, Scales, ShieldCheck, Waveform } from '@phosphor-icons/react';
import { Brand, Plate } from '../components/ui';
import { Led } from '../components/instrument';
import { ToolCallCard } from '../vendor/affectui/tool-call-card';
import { saveSession, startSession, type Role } from '../lib/api';

const ROLES: { role: Role | 'board'; title: string; body: string; icon: ReactNode; path: string }[] = [
  { role: 'field', title: 'Field technician', body: 'Phone at the equipment. Talk, show the tag, record the work.', icon: <HardHat size={18} />, path: '/field' },
  { role: 'checker', title: 'Checker', body: 'An independent second read of the same tag.', icon: <Binoculars size={18} />, path: '/checker' },
  { role: 'stores', title: 'Stores', body: 'Read back the exact SKU, then issue one kit.', icon: <Package size={18} />, path: '/stores' },
  { role: 'board', title: 'Control room', body: 'Every order, hold, decision and handover, live.', icon: <Monitor size={18} />, path: '/board' },
];

export function Join() {
  const [pick, setPick] = useState<(typeof ROLES)[number] | null>(null);
  const [name, setName] = useState(localStorage.getItem('parallax.name') ?? '');
  const [code, setCode] = useState(localStorage.getItem('parallax.crew') ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go(r = pick) {
    if (!r) return;
    if (r.role === 'board') { location.href = r.path; return; }
    setBusy(true); setErr('');
    try {
      const s = await startSession(r.role, name.trim() || 'Crew', code);
      localStorage.setItem('parallax.name', name.trim()); localStorage.setItem('parallax.crew', code);
      saveSession(s);
      location.href = r.path;
    } catch (e) { setErr((e as Error).message === 'Authentication required.' ? 'Crew code not accepted.' : (e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="topbar" style={{ background: 'rgba(255,255,255,.8)' }}>
        <Brand />
        <div className="grow" />
        <a className="btn ghost sm desk-only" href="/proof">How it decides</a>
        <a className="btn ghost sm desk-only" href="/labels">Tag labels</a>
        <a className="btn primary sm" href="/board">Open control room</a>
      </div>
      <div style={{ background: 'linear-gradient(180deg, #fff 0, var(--bg) 640px)' }}>
        <div className="page" style={{ maxWidth: 1120 }}>
          <section className="hero">
            <span className="chip accent" style={{ justifySelf: 'start', height: 26, padding: '0 10px', fontSize: 12.5 }}><Waveform size={13} weight="bold" />Voice work orders on Gemini Live · Hindi and English</span>
            <h1>Two people. One asset.<br /><span style={{ color: 'var(--muted)' }}>One record.</span></h1>
            <p>The wrong pump gets repaired when two people hear two different tags. Parallax lets a maintenance crew run the job by voice, and only moves the work order when both people have read the same asset the order expects.</p>
            <div className="row" style={{ gap: 10, marginTop: 6 }}>
              <a className="btn accent lg" href="#join">Join a crew <ArrowRight size={16} /></a>
              <a className="btn lg" href="/proof">See how it decides</a>
            </div>
          </section>
          <StoryShot />

          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 28, margin: '64px 0 8px' }}>
            {[
              [<Waveform size={18} key="a" />, 'Gemini proposes', 'Gemini Live listens in Hindi, English or both, can be interrupted, and turns speech into a tool call. A proposal, never a write.'],
              [<Ear size={18} key="b" />, 'Parallax checks', 'A second ear compares the ID with what was actually said. Deterministic rules check revision, role, stock and evidence.'],
              [<Scales size={18} key="c" />, 'People decide', 'Two workers confirm the same asset. Stores reads back the kit. A supervisor gives an explicit yes before closure.'],
            ].map(([ic, t, b]) => (
              <div key={String(t)} className="col" style={{ gap: 8 }}>
                <div className="row ink" style={{ gap: 8, fontWeight: 600, fontSize: 15 }}><span style={{ color: 'var(--accent)' }}>{ic}</span>{t}</div>
                <div className="muted" style={{ fontSize: 14 }}>{b}</div>
              </div>
            ))}
          </section>

          <section id="join" style={{ margin: '64px 0 24px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 28, alignItems: 'start' }}>
            <div className="col" style={{ gap: 8 }}>
              <h2 style={{ fontSize: 28, letterSpacing: '-0.03em' }}>Join the shift</h2>
              <div className="muted" style={{ fontSize: 15, maxWidth: 420 }}>Open this on two phones, one as the field technician and one as the checker. Print the tag labels or read them off the screen.</div>
              <div className="row muted" style={{ fontSize: 13, marginTop: 10, gap: 8 }}><ShieldCheck size={16} />The supervisor approves through an ADK agent built for Gemini Enterprise. Site staff keep authority over permits and work release.</div>
            </div>
            <div className="panel" style={{ overflow: 'hidden' }}>
              {ROLES.map(r => (
                <div key={r.role}>
                  <button className={`role-li ${pick?.role === r.role ? 'on' : ''}`} onClick={() => (r.role === 'board' ? void go(r) : setPick(r))}>
                    <span className="ic">{r.icon}</span>
                    <span><span className="ink" style={{ fontWeight: 600, display: 'block' }}>{r.title}</span><span className="muted" style={{ fontSize: 13 }}>{r.body}</span></span>
                    <ArrowRight size={16} color="var(--faint)" />
                  </button>
                  {pick?.role === r.role && r.role !== 'board' ? (
                    <form className="col" style={{ padding: '4px 18px 18px 68px', gap: 10, animation: 'enter .25s var(--out)' }} onSubmit={e => { e.preventDefault(); void go(); }}>
                      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                        <input className="input grow" style={{ minWidth: 140 }} value={name} onChange={e => setName(e.target.value)} placeholder="Your name" autoFocus />
                        <input className="input grow" style={{ minWidth: 140 }} type="password" value={code} onChange={e => setCode(e.target.value)} placeholder="Crew code" />
                      </div>
                      <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !code} type="submit">Join as {r.title.toLowerCase()} <ArrowRight size={14} /></button>
                      {err ? <div style={{ color: 'var(--hold-ink)', fontSize: 13 }}>{err}</div> : null}
                    </form>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
          <div className="faint" style={{ fontSize: 12.5, padding: '28px 0 12px', borderTop: '1px solid var(--line)' }}>Parallax · Build with Google Gemini 2026 · Unit 3 cooling water bay is synthetic site data for the prototype.</div>
        </div>
      </div>
    </>
  );
}

/** The product in motion: the real WO-1042 story, speech on the left, Gemini's checked tool calls and the two tags on the right. */
type Frame = { who: 'Field' | 'Checker'; said: string; tool: string; summary: string; status: 'running' | 'success' | 'error'; error?: string; f?: string; c?: string; state: 'open' | 'hold' | 'ok'; note: string };
const FRAMES: Frame[] = [
  { who: 'Field', said: 'Main B-12 pe hoon.', tool: 'report_observation', summary: 'Field reports B-12 · heard B-12, agrees', status: 'success', f: 'B-12', state: 'open', note: 'Waiting for an independent read' },
  { who: 'Checker', said: 'Mujhe B-21 dikh raha hai.', tool: 'report_observation', summary: 'Checker reports B-21', status: 'error', error: 'ASSET_MISMATCH · order held, no spare can be issued', f: 'B-12', c: 'B-21', state: 'hold', note: 'Held: the two reads disagree' },
  { who: 'Checker', said: 'Ruko, B-12 hai, B-21 nahi.', tool: 'report_observation', summary: 'Second ear: heard B-21 > B-12, last ID wins · agrees', status: 'success', f: 'B-12', c: 'B-12', state: 'open', note: 'Revision 3 · both must confirm again' },
  { who: 'Field', said: 'Haan, B-12 confirm.', tool: 'confirm_asset', summary: 'Both confirmed B-12 at revision 3', status: 'success', f: 'B-12', c: 'B-12', state: 'ok', note: 'Verified · stores may issue SK-12' },
];

function StoryShot() {
  const [i, setI] = useState(0);
  const [run, setRun] = useState(true);
  useEffect(() => { setRun(true); const a = setTimeout(() => setRun(false), 900); const b = setTimeout(() => setI(x => (x + 1) % FRAMES.length), 3400); return () => { clearTimeout(a); clearTimeout(b); }; }, [i]);
  const fr = FRAMES[i]!;
  const said = FRAMES.slice(0, i + 1).slice(-3);
  return (
    <div className="shot" style={{ marginTop: 8 }}>
      <div className="row" style={{ height: 40, padding: '0 14px', borderBottom: '1px solid var(--line)', background: 'var(--s2)', gap: 6 }}>
        <i style={{ width: 10, height: 10, borderRadius: 5, background: '#e3e5e9' }} /><i style={{ width: 10, height: 10, borderRadius: 5, background: '#e3e5e9' }} /><i style={{ width: 10, height: 10, borderRadius: 5, background: '#e3e5e9' }} />
        <span className="mono faint" style={{ fontSize: 12, marginLeft: 10 }}>WO-1042 · Replace mechanical seal, pump B-12</span>
        <div className="grow" />
        <span className={`pill ${fr.state === 'hold' ? 'hold' : fr.state === 'ok' ? 'ok' : 'live'}`}>{fr.state === 'hold' ? 'On hold' : fr.state === 'ok' ? 'Verified' : 'Verifying'}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 0.9fr) minmax(0, 1.1fr)', minHeight: 330 }} className="story">
        <div className="col" style={{ padding: 22, gap: 12, borderRight: '1px solid var(--line)' }}>
          <div className="label row" style={{ gap: 6, marginBottom: 'auto' }}><Waveform size={14} color="var(--accent)" />Gemini Live · what the crew said</div>
          {said.map((x, k) => (
            <div key={`${i}-${k}`} className="col" style={{ gap: 3, alignItems: x.who === 'Field' ? 'flex-start' : 'flex-end', opacity: k === said.length - 1 ? 1 : 0.45, animation: k === said.length - 1 ? 'enter .35s var(--out)' : undefined }}>
              <span className="faint" style={{ fontSize: 11.5 }}>{x.who === 'Field' ? 'Ravi · field' : 'Anjali · checker'}</span>
              <span style={{ background: x.who === 'Field' ? 'var(--s1)' : 'var(--s2)', border: '1px solid var(--line)', borderRadius: 12, padding: '8px 12px', fontSize: 14.5, color: 'var(--display)' }}>{x.said}</span>
            </div>
          ))}
        </div>
        <div className="col" style={{ padding: 22, gap: 18 }}>
          <div className="col" style={{ gap: 8 }}>
            <div className="label row" style={{ gap: 6 }}><Eye size={14} />Gemini proposed · Parallax checked</div>
            <ToolCallCard key={i} name={fr.tool} summary={fr.summary} status={run ? 'running' : fr.status} error={fr.error} duration={run ? undefined : [1110, 980, 1150, 640][i]} icon={fr.tool === 'confirm_asset' ? <CheckCircle size={15} /> : <Eye size={15} />} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
            {[['Field reads', fr.f, fr.f ? (fr.state === 'ok' ? 'good' : undefined) : undefined], ['Checker reads', fr.c, fr.c ? (fr.state === 'hold' ? 'bad' : fr.state === 'ok' ? 'good' : undefined) : undefined], ['Order expects', 'B-12', fr.state === 'ok' ? 'good' : undefined]].map(([k, id, st]) => (
              <div key={k} className="col" style={{ gap: 6 }}><span className="label">{k}</span><span><Plate id={id as string | undefined} size="md" state={st as 'good' | 'bad' | undefined} /></span></div>
            ))}
          </div>
          <div className="row" style={{ gap: 8, fontSize: 13.5, color: fr.state === 'hold' ? 'var(--hold-ink)' : fr.state === 'ok' ? 'var(--ok-ink)' : 'var(--text)' }} key={'n' + i}>
            <Led kind={fr.state === 'hold' ? 'hold' : fr.state === 'ok' ? 'ok' : 'on'} /><span style={{ animation: 'enter .35s var(--out)' }}>{fr.note}</span>
          </div>
          <div className="row" style={{ gap: 5, marginTop: 'auto' }}>{FRAMES.map((_, k) => <button key={k} aria-label={`Step ${k + 1}`} onClick={() => setI(k)} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 4, border: 0, padding: 0, cursor: 'pointer', background: k === i ? 'var(--display)' : 'var(--line2)', transition: 'width .3s var(--out)' }} />)}</div>
        </div>
      </div>
    </div>
  );
}
