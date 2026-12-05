import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BatteryFull, CellSignalFull, WifiHigh, ArrowsClockwise, SpeakerHigh, ArrowRight, Binoculars, Camera, ChatCircleText, CheckCircle, ClockCounterClockwise, Ear, Eye, HardHat, Lightning, Microphone, Monitor, Package, ShieldCheck, Sparkle, Waveform } from '@phosphor-icons/react';
import { Brand, Plate } from '../components/ui';
import { Led } from '../components/instrument';
import { ToolCallCard } from '../vendor/affectui/tool-call-card';
import { saveSession, startSession, type Role } from '../lib/api';
import { DEMO_CREW_CODE } from '../lib/demo';
import './landing.css';

/* ---------------------------------------------------------------- the story the hero plays (WO-1042, as recorded) */
type Side = { tag?: string; said?: string; reply?: string; talking?: boolean };
type Beat = { label: string; field: Side; checker: Side; tool: string; summary: string; status: 'success' | 'error'; error?: string; f?: string; c?: string; state: 'open' | 'hold' | 'ok'; verdict: string; ms: number };
const BEATS: Beat[] = [
  { label: 'Field reads the tag', field: { tag: 'B-12', said: 'Main B-12 pe hoon.', reply: 'B-12 noted. Waiting for the checker.', talking: true }, checker: { tag: 'B-12' }, tool: 'report_observation', summary: 'Field reports B-12 · heard B-12, agrees', status: 'success', f: 'B-12', state: 'open', verdict: 'One read is not enough. Waiting for an independent one.', ms: 1110 },
  { label: 'Checker disagrees', field: { tag: 'B-12', said: 'Main B-12 pe hoon.' }, checker: { tag: 'B-12', said: 'Mujhe B-21 dikh raha hai.', reply: 'Held. Field read B-12, you read B-21.', talking: true }, tool: 'report_observation', summary: 'Checker reports B-21', status: 'error', error: 'ASSET_MISMATCH · order held, no spare can be issued', f: 'B-12', c: 'B-21', state: 'hold', verdict: 'Held. The two reads disagree, so nothing moves.', ms: 980 },
  { label: 'Correction heard', field: { tag: 'B-12', said: 'Main B-12 pe hoon.' }, checker: { tag: 'B-12', said: 'Ruko, B-12 hai, B-21 nahi.', reply: 'Corrected to B-12. Both of you confirm, please.', talking: true }, tool: 'report_observation', summary: 'Second ear: B-21 taken back, B-12 stands', status: 'success', f: 'B-12', c: 'B-12', state: 'open', verdict: 'Corrected at revision 3. Both must confirm again.', ms: 1150 },
  { label: 'Both confirm', field: { tag: 'B-12', said: 'Haan, B-12 confirm.', reply: 'Verified. Stores may issue SK-12.', talking: true }, checker: { tag: 'B-12', said: 'Confirm.' }, tool: 'confirm_asset', summary: 'Both confirmed B-12 at revision 3', status: 'success', f: 'B-12', c: 'B-12', state: 'ok', verdict: 'Verified. Stores may now issue one SK-12 kit.', ms: 640 },
];
const BEAT_MS = 4200;

function Wave({ on }: { on?: boolean }) {
  const [t, setT] = useState(0);
  useEffect(() => { if (!on) return undefined; const id = setInterval(() => setT(x => x + 1), 120); return () => clearInterval(id); }, [on]);
  return <span className={`wave ${on ? 'on' : ''}`} aria-hidden>{Array.from({ length: 18 }, (_, k) => <i key={k} style={{ height: on ? 4 + Math.abs(Math.sin((t + k) * 0.9) * Math.cos(k * 0.7)) * 16 : 4 }} />)}</span>;
}

function Phone({ who, role, side, beat }: { who: string; role: string; side: Side; beat: number }) {
  return (
    <div className="phone" aria-label={`${who}'s phone`}>
      <i className="phone-btn a" /><i className="phone-btn b" /><i className="phone-btn c" />
      <div className="phone-in">
        <div className="phone-status"><span className="pclock">10:24</span><span className="island" /><span className="sig"><CellSignalFull size={12} weight="fill" /><WifiHigh size={12} weight="bold" /><BatteryFull size={15} weight="fill" /></span></div>
        <div className="phone-top"><span className="av">{who[0]}</span><span className="nm"><b>{who}</b><span>{role} · WO-1042</span></span><div className="grow" /><span className={`live-tag ${side.talking ? 'on' : ''}`}><i />Live</span></div>
        <div className={`phone-cam ${side.tag ? 'seen' : ''}`}>
          <span className="pipe p1" /><span className="pipe p2" />
          <span className="nameplate"><span className="np-h"><span>PUMP</span><span>UNIT 3</span></span><span className="np-id">{side.tag ?? '- -'}</span><span className="np-f"><span>1450 RPM</span><span>11 kW</span></span><i className="rv r1" /><i className="rv r2" /><i className="rv r3" /><i className="rv r4" /></span>
          <span className="reticle" />
          <span className="read"><Camera size={11} weight="fill" />{side.tag ? <>Camera sees <b>{side.tag}</b></> : 'Looking for a tag'}</span>
        </div>
        <div className="phone-chat" key={beat}>
          {side.said ? <span className="bub me">{side.said}</span> : null}
          {side.reply ? <span className="bub ai"><span className="who"><Sparkle size={10} weight="fill" /> Gemini Live</span>{side.reply}</span> : null}
        </div>
        <div className="phone-talk">
          <span className="ctl"><Camera size={15} weight="fill" /></span>
          <span className={`mic ${side.talking ? 'live' : ''}`}><Microphone size={17} weight="fill" /></span>
          <Wave on={side.talking} />
          <span className="ctl"><SpeakerHigh size={15} weight="fill" /></span>
        </div>
        <span className="home" />
      </div>
    </div>
  );
}

function Scene() {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => { if (!auto) return undefined; const t = setTimeout(() => setI(x => (x + 1) % BEATS.length), BEAT_MS); return () => clearTimeout(t); }, [i, auto]);
  const beat = BEATS[i]!;
  const fOk = beat.f ? beat.f === 'B-12' : undefined; const cOk = beat.c ? beat.c === 'B-12' : undefined;
  const stroke = (ok: boolean | undefined) => (ok === undefined ? 'var(--line2)' : !ok ? 'var(--hold)' : beat.state === 'ok' ? 'var(--ok)' : 'var(--line3)');
  return (
    <div className="scene" aria-label="Replay of work order WO-1042">
      <svg className="scene-lines" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden>
        <path d="M 250 250 L 420 250" stroke={stroke(fOk)} strokeDasharray={fOk === undefined ? '4 6' : undefined} vectorEffect="non-scaling-stroke" />
        <path d="M 750 250 L 580 250" stroke={stroke(cOk)} strokeDasharray={cOk === undefined ? '4 6' : undefined} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="scene-grid">
        <Phone who="Ravi" role="field" side={beat.field} beat={i} />
        <div className="record">
          <div className="record-h"><span className="mono ink" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>WO-1042</span><span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>Replace mechanical seal, pump B-12</span><div className="grow" /><span className={`pill ${beat.state === 'hold' ? 'hold' : beat.state === 'ok' ? 'ok' : 'live'}`}>{beat.state === 'hold' ? 'On hold' : beat.state === 'ok' ? 'Verified' : 'Verifying'}</span></div>
          <div className="record-b">
            <div className="label row" style={{ gap: 6 }}><Eye size={13} />Gemini proposed · Parallax checked</div>
            <ToolCallCard key={i} name={beat.tool} summary={beat.summary} status={beat.status} error={beat.error} duration={beat.ms} icon={beat.tool === 'confirm_asset' ? <CheckCircle size={15} /> : <Eye size={15} />} />
            <div className="reads">
              {([['Field', beat.f, fOk], ['Checker', beat.c, cOk], ['Order expects', 'B-12', true]] as const).map(([k, id, ok]) => (
                <div key={k}><span className="label">{k}</span><Plate id={id} size="md" state={id ? (ok === false ? 'bad' : beat.state === 'ok' ? 'good' : undefined) : undefined} /></div>
              ))}
            </div>
            <div className="verdict" key={'v' + i} style={{ color: beat.state === 'hold' ? 'var(--hold-ink)' : beat.state === 'ok' ? 'var(--ok-ink)' : 'var(--display)', animation: 'enter .35s var(--out)' }}>
              <Led kind={beat.state === 'hold' ? 'hold' : beat.state === 'ok' ? 'ok' : 'on'} />{beat.verdict}
            </div>
          </div>
        </div>
        <Phone who="Anjali" role="checker" side={beat.checker} beat={i} />
      </div>
      <div className="scene-steps" role="tablist" aria-label="Story steps">
        {BEATS.map((b, k) => (
          <button key={k} role="tab" aria-selected={k === i} className={k === i ? 'on' : ''} onClick={() => { setI(k); setAuto(false); }}>
            <span className="n">0{k + 1}</span>{b.label}
            {k === i && auto ? <span className="bar"><i key={i} style={{ animationDuration: `${BEAT_MS}ms` }} /></span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- how it works: one stage that follows the scroll */
const STEPS: { t: string; p: string; g: string; card: ReactNode }[] = [
  {
    t: 'Speak the way the crew speaks', p: 'Hindi, English or both in one sentence. Interrupt Gemini mid-reply and it stops. The phone camera reads the tag in the same session.', g: 'Gemini Live · native audio · barge-in',
    card: (<div className="panel-x"><div className="hd"><Waveform size={15} color="var(--accent)" />Live session · Ravi, field</div><div className="bd">
      <span className="bub me" style={{ justifySelf: 'end' }}>Main B-12 pe hoon, seal leak kar raha hai.</span>
      <span className="bub ai">Noted B-12. Is the pump isolated?</span>
      <span className="bub me" style={{ justifySelf: 'end' }}>Haan, isolated hai.</span>
      <div className="row faint" style={{ gap: 8, fontSize: 12 }}><Camera size={13} />Camera read B-12 · matches the spoken ID</div></div></div>),
  },
  {
    t: 'A second ear checks every ID', p: 'Before a tool call runs, Parallax compares its ID with what the person actually said. If Gemini heard SK-12 but the worker said SK-21, nothing is written.', g: 'Transcript vs tool argument',
    card: (<div className="col" style={{ gap: 10 }}>
      <ToolCallCard name="propose_spare" summary="Gemini proposed SK-12" status="error" error="HEARD_MISMATCH · speaker said SK-21, proposal withheld" duration={920} icon={<Package size={15} />} defaultOpen />
      <div className="row" style={{ gap: 8, fontSize: 13 }}><Ear size={15} color="var(--hold)" /><span className="muted">Heard</span><span className="mono ink">SK-21</span><span className="muted">· proposed</span><span className="mono" style={{ color: 'var(--hold-ink)' }}>SK-12</span><span style={{ color: 'var(--hold-ink)' }}>withheld</span></div></div>),
  },
  {
    t: 'Two lines of sight, one asset', p: 'The field technician and an independent checker each read the tag. The order moves only when both reads match the asset the order expects, at the same revision.', g: 'Deterministic rules · revision-checked',
    card: (<div className="panel-x"><div className="hd"><Binoculars size={15} />Lines of sight · WO-1042</div><div className="bd" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      {[['Field', 'B-12'], ['Checker', 'B-12'], ['Expects', 'B-12']].map(([k, id]) => <div key={k} className="col" style={{ gap: 6 }}><span className="label">{k}</span><span><Plate id={id} size="md" state="good" /></span></div>)}
      <div className="row" style={{ gridColumn: '1 / -1', gap: 8, color: 'var(--ok-ink)', fontSize: 13.5, fontWeight: 500 }}><Led kind="ok" />Verified at revision 3</div></div></div>),
  },
  {
    t: 'Stores reads the kit back', p: 'Stores reads the exact SKU off the box. A wrong kit is stopped at the counter, not at the pump. One kit is reserved against the order.', g: 'Readback · stock reserved',
    card: (<div className="col" style={{ gap: 8 }}>
      <ToolCallCard name="stores_readback" summary="Read back SK-21" status="error" error="READBACK_MISMATCH · SK-21 does not fit B-12" duration={410} icon={<Package size={15} />} />
      <ToolCallCard name="stores_readback" summary="Read back SK-12 · matched" status="success" duration={380} icon={<Package size={15} />} />
      <ToolCallCard name="stores_confirm" summary="One kit reserved · 1 of 2 left" status="success" duration={300} icon={<CheckCircle size={15} />} /></div>),
  },
  {
    t: 'A person signs it off', p: 'The supervisor sees the part tag, the photo and the record, and gives an explicit yes. Missing evidence sends the job back, with the reason.', g: 'ADK agent built for Gemini Enterprise',
    card: (<div className="panel-x"><div className="hd"><ShieldCheck size={15} color="var(--ok)" />Supervisor decision</div><div className="bd">
      <div style={{ fontWeight: 600, color: 'var(--display)' }}>Approve closure of WO-1042?</div><div className="muted" style={{ fontSize: 13 }}>Part tag SK-12 · completion photo attached · 15 checked actions</div>
      <div className="row" style={{ gap: 8 }}><span className="btn sm primary">Approve</span><span className="btn sm">Return</span></div>
      <div className="row" style={{ gap: 8, fontSize: 12.5, color: 'var(--ok-ink)' }}><CheckCircle size={14} weight="fill" />Closed with a receipt at revision 4</div></div></div>),
  },
];

function HowItWorks() {
  const [on, setOn] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    const io = new IntersectionObserver(es => { es.forEach(e => { if (e.isIntersecting) setOn(Number((e.target as HTMLElement).dataset.i)); }); }, { rootMargin: '-45% 0px -45% 0px' });
    refs.current.forEach(r => r && io.observe(r));
    return () => io.disconnect();
  }, []);
  return (
    <>
      <div className="how">
        <div className="how-steps">
          {STEPS.map((s, k) => (
            <div key={k} data-i={k} ref={el => { refs.current[k] = el; }} className={`how-step ${on === k ? 'on' : ''}`}>
              <span className="n">0{k + 1} / 05</span><h3>{s.t}</h3><p>{s.p}</p><span className="g"><Sparkle size={13} />{s.g}</span>
            </div>
          ))}
        </div>
        <div className="how-stage"><div className="card" key={on}>{STEPS[on]!.card}</div></div>
      </div>
      <div className="how-mobile">
        {STEPS.map((s, k) => (
          <div key={k} className="col" style={{ gap: 12 }}>
            <span className="mono faint" style={{ fontSize: 12 }}>0{k + 1} / 05</span>
            <h3 style={{ margin: 0, fontSize: 22, letterSpacing: '-0.02em', color: 'var(--display)' }}>{s.t}</h3>
            <p className="muted" style={{ margin: 0 }}>{s.p}</p>
            <div className="how-stage">{s.card}</div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- use cases: same engine, a different rule pack */
type Case = { k: string; icon: ReactNode; t: string; p: string; a: string; b: string; built?: boolean; rules: [string, string][]; file: string };
const CASES: Case[] = [
  { k: 'Plant maintenance', icon: <HardHat size={15} />, built: true, file: 'plant-maintenance', t: 'Open the right pump. Fit the right seal.', p: 'Field technician and checker read the asset tag. Stores reads the kit back. A supervisor closes the order with evidence.', a: 'B-12', b: 'SK-12',
    rules: [['two_person_read', 'asset_tag'], ['second_ear', '[asset, sku]'], ['readback', 'stores'], ['evidence', '[part_tag, completion_photo]'], ['closure', 'supervisor']] },
  { k: 'Hospital medication', icon: <ShieldCheck size={15} />, file: 'high-alert-medication', t: 'Two nurses. One patient. One drug.', p: 'High-alert medicines need an independent double check. Both nurses read the wristband and the vial aloud, and the dose waits until the reads match the order.', a: 'MRN 4471', b: 'HEP-5K',
    rules: [['two_person_read', '[patient_band, drug_barcode]'], ['second_ear', '[mrn, drug, dose]'], ['readback', 'pharmacy'], ['closure', 'charge_nurse']] },
  { k: 'Aircraft maintenance', icon: <Binoculars size={15} />, file: 'required-inspection', t: 'The mechanic does. The inspector verifies.', p: 'Required inspection items need a second signature. Mechanic and inspector read the part serial and torque value, and the task card closes only on a match.', a: 'SN 77-0412', b: '25 Nm',
    rules: [['two_person_read', '[part_serial, torque]'], ['second_ear', '[serial, value]'], ['evidence', '[photo, torque_log]'], ['closure', 'inspector']] },
  { k: 'Power line switching', icon: <Lightning size={15} />, file: 'switching-order', t: 'Isolate the feeder you mean to.', p: 'Before switching, the lineman and the spotter read the feeder and switch IDs. The step is held if they hear two different numbers.', a: 'FDR-11', b: 'SW-4B',
    rules: [['two_person_read', '[feeder_id, switch_id]'], ['second_ear', '[feeder, switch]'], ['readback', 'control_room'], ['closure', 'dispatcher']] },
];

function UseCases() {
  const [k, setK] = useState(0);
  const c = CASES[k]!;
  return (
    <>
      <div className="uc-tabs" role="tablist">{CASES.map((x, n) => <button key={x.k} role="tab" aria-selected={n === k} className={n === k ? 'on' : ''} onClick={() => setK(n)}>{x.icon}{x.k}</button>)}</div>
      <div className="uc" key={k} style={{ animation: 'enter .35s var(--out)' }}>
        <div className="uc-l">
          <span className={`st ${c.built ? 'live' : 'next'}`} style={{ marginLeft: 0, justifySelf: 'start' }}>{c.built ? 'Built in this prototype' : 'Same engine, new rule pack'}</span>
          <h3>{c.t}</h3><p>{c.p}</p>
          <div className="pair"><span>Both must read</span><Plate id={c.a} size="sm" /><span>and</span><Plate id={c.b} size="sm" /></div>
        </div>
        <pre className="uc-r" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
          <span className="c">{c.built ? '# what Parallax enforces today, summarised' : `# example rule pack: ${c.file}`}</span>{'\n'}
          {c.rules.map(([a, b]) => <span key={a}><span className="k">{a}</span>: <span className="s">{b}</span>{'\n'}</span>)}
          <span className="badge">{c.built ? 'Enforced in code' : 'Concept'}</span>
        </pre>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- page */
const ROLES: { role: Role | 'board'; title: string; body: string; icon: ReactNode; path: string }[] = [
  { role: 'field', title: 'Field technician', body: 'Phone at the equipment. Talk, show the tag, record the work.', icon: <HardHat size={18} />, path: '/field' },
  { role: 'checker', title: 'Checker', body: 'An independent second read of the same tag.', icon: <Binoculars size={18} />, path: '/checker' },
  { role: 'stores', title: 'Stores', body: 'Read back the exact SKU, then issue one kit.', icon: <Package size={18} />, path: '/stores' },
  { role: 'board', title: 'Control room', body: 'Every order, hold, decision and handover, live.', icon: <Monitor size={18} />, path: '/board' },
];

const FIGS: [string, string, string, ReactNode, string][] = [
  ['FIG 0.1', 'Misheard', 'The worker says SK-21. The model proposes SK-12, the approved kit, because it is likelier. A second ear compares the two and withholds it.', <Ear size={15} key="a" />, 'heard SK-21 · proposed SK-12 · withheld'],
  ['FIG 0.2', 'Misread', 'One person reads B-12, the other reads B-21. Nothing moves until both reads match the order, and the hold says exactly why.', <Binoculars size={15} key="b" />, 'field B-12 · checker B-21 · held'],
  ['FIG 0.3', 'Mis-signed', 'An order is closed with no part tag or photo. Parallax sends it back with the reason, and only a person can approve closure.', <ShieldCheck size={15} key="c" />, 'evidence missing · returned'],
];
const STACK: [string, string, string, 'live' | 'built' | 'next', ReactNode][] = [
  ['Gemini Live', 'gemini-3.8-live', 'Voice in Hindi and English, barge-in, and a tool call for every crew action.', 'live', <Waveform size={16} key="1" />],
  ['Camera tag read', 'gemini-3.8-flash', 'Reads the asset tag from the phone camera, as a second witness to the spoken ID.', 'live', <Camera size={16} key="2" />],
  ['Shift handover', 'gemini-3.8-flash', 'Writes the shift note in English or Hindi from recorded facts only. Every ID is checked.', 'live', <Sparkle size={16} key="3" />],
  ['Spoken handover', 'Gemini TTS', 'Reads the checked handover note aloud in English or Hindi for the incoming shift.', 'built', <SpeakerHigh size={16} key="7" />],
  ['Session resumption', 'Live API', 'If the connection drops mid-job, the same Gemini session resumes with its context.', 'built', <ArrowsClockwise size={16} key="8" />],
  ['Conversation recall', 'Live tool · read-only', 'Gemini quotes what was said, by whom and when, straight from the record.', 'built', <ClockCounterClockwise size={16} key="4" />],
  ['Supervisor agent', 'Google ADK', 'Shows the evidence and needs an explicit yes before closure. Runs locally in adk web.', 'built', <ShieldCheck size={16} key="5" />],
  ['Gemini Enterprise', 'Agent Engine · Cloud Run · Firestore', 'The supervisor inside Gemini Enterprise, the server on Cloud Run, the record in Firestore.', 'next', <Monitor size={16} key="6" />],
];
const RECALL: [string, string, string, boolean?][] = [
  ['21:13', 'Ravi · field', 'Main B-12 pe hoon.'], ['21:14', 'Anjali · checker', 'Mujhe B-21 dikh raha hai.', true], ['21:14', 'Gemini', 'Held. Field read B-12, you read B-21.'],
  ['21:15', 'Anjali · checker', 'Ruko, B-12 hai, B-21 nahi.', true], ['21:15', 'Ravi · field', 'Haan, B-12 confirm.'], ['21:18', 'Imran · stores', 'S K one two. Reserve karo.'],
];

export function Join() {
  const [pick, setPick] = useState<(typeof ROLES)[number] | null>(null);
  const [name, setName] = useState(localStorage.getItem('parallax.name') ?? '');
  const [code, setCode] = useState(localStorage.getItem('parallax.crew') || DEMO_CREW_CODE);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 8); f(); window.addEventListener('scroll', f, { passive: true }); return () => window.removeEventListener('scroll', f); }, []);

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
    <div className="lp">
      <nav className={`lp-nav ${scrolled ? 'scrolled' : ''}`}>
        <span style={{ marginRight: 14, display: 'flex' }}><Brand /></span>
        <a className="lk" href="#how">How it works</a><a className="lk" href="#recall">Recall</a><a className="lk" href="#use-cases">Use cases</a><a className="lk" href="/proof">Proof</a>
        <div className="grow" />
        <a className="btn ghost sm desk-only" href="/try">Join a crew</a>
        <a className="btn primary sm" href="/board">Open control room</a>
      </nav>

      <div className="lp-w">
        <section className="lp-hero">
          <span className="lp-eyebrow"><b>Parallax</b> · voice work orders on Gemini Live</span>
          <h1 className="lp-h"><span className="nb">Two people.</span> <span className="nb">One asset.</span><br /><span className="soft">One record.</span></h1>
          <p className="lp-lead">B-12 and B-21 sound the same on a plant floor. Parallax lets a crew run the job by voice, and holds it until two people have read the same tag.</p>
          <div className="ctas"><a className="btn accent lg" href="/try">Try it now <ArrowRight size={16} /></a><a className="btn lg" href="#how">See how it decides</a></div>
        </section>

        <Scene />

        <div className="lp-proofline">
          <span><b>1.11 s</b>end of speech to a checked action</span>
          <span><b>10 / 12</b>misheard spares caught before a write</span>
          <span><b>0 / 48</b>wrong writes in the sandbox</span>
          <a className="src" href="/proof">Gemini 3.8 Live benchmark, 1 Dec 2026 <ArrowRight size={11} /></a>
        </div>

        <section className="lp-sec">
          <div className="lp-sec-h"><h2 className="lp-h2">The model can mishear.<br /><span className="soft">The record cannot.</span></h2><p>Voice is the fastest way to work with gloves on and hands full. It is also how two people end up sure of two different tags. Parallax keeps the speed and removes the guess.</p></div>
          <div className="figs">
            {FIGS.map(([l, h, p, ic, say]) => (
              <div className="fig" key={l}><span className="fl">{l}</span><h3>{h}</h3><p>{p}</p><span className="say">{ic}<span className="mono" style={{ fontSize: 12 }}>{say}</span></span></div>
            ))}
          </div>
        </section>

        <section className="lp-sec" id="how">
          <div className="lp-sec-h"><h2 className="lp-h2">Gemini proposes.<br /><span className="soft">Rules decide. People approve.</span></h2><p>Every spoken request becomes a tool call. Before anything is written, Parallax checks it against the transcript, the order revision, the role, the stock and the evidence.</p></div>
          <HowItWorks />
        </section>

        <section className="lp-sec" id="recall">
          <div className="lp-sec-h"><h2 className="lp-h2">Nobody has to remember.<br /><span className="soft">Every word is on the record.</span></h2><p>Ask Gemini what someone said and it answers from the record, quoting the words and the time. It cannot paraphrase an ID or change the order while it looks.</p></div>
          <div className="recall">
            <div className="panel-x"><div className="hd"><ChatCircleText size={15} color="var(--accent)" />Ravi asks, 21:31</div><div className="bd">
              <span className="bub me" style={{ justifySelf: 'end' }}>Anjali ne tag ke baare mein kya bola tha?</span>
              <ToolCallCard name="recall_conversation" summary="who: checker · about: tag · 2 matches" status="success" duration={14} icon={<ClockCounterClockwise size={15} />} />
              <span className="bub ai">At 21:14 Anjali said "Mujhe B-21 dikh raha hai." At 21:15 she corrected it: "Ruko, B-12 hai, B-21 nahi." You both then confirmed B-12.</span>
              <span className="faint" style={{ fontSize: 12 }}>Read-only. The order stays at revision 4.</span>
            </div></div>
            <div className="panel-x"><div className="hd"><ClockCounterClockwise size={15} />WO-1042 · conversation</div><div className="bd" style={{ gap: 0 }}>
              <div className="tl">{RECALL.map(([t, w, q, hit], n) => <div key={n} className={`tl-i ${hit ? 'hit' : ''}`}><span className="t">{t}</span><span className="d" /><span><span className="w">{w}</span><q>{q}</q></span></div>)}</div>
            </div></div>
          </div>
        </section>

        <section className="lp-sec" id="use-cases">
          <div className="lp-sec-h"><h2 className="lp-h2">Built for pumps.<br /><span className="soft">Works wherever two people must agree.</span></h2><p>The engine is a short set of rules: who must read what, what the second ear listens for, who reads back, and who signs off. Change the rule pack and the same loop fits another floor.</p></div>
          <UseCases />
        </section>

        <section className="lp-sec">
          <div className="lp-sec-h"><h2 className="lp-h2">Built on Gemini.<br /><span className="soft">Every status here is real.</span></h2><p>Live runs in this prototype today. Built has code and tests and runs locally. Next is ready and waits on a Google Cloud billing account.</p></div>
          <div className="stack">
            {STACK.map(([n, m, p, s, ic]) => (
              <div key={n}><span className="nm">{ic}{n}<span className={`st ${s}`}>{s === 'live' ? 'Live' : s === 'built' ? 'Built' : 'Next'}</span></span><span className="md">{m}</span><p>{p}</p></div>
            ))}
          </div>
        </section>

        <section className="final" id="join">
          <div className="col" style={{ gap: 14 }}>
            <h2 className="lp-h2">Try it with two phones.</h2>
            <p className="lp-lead" style={{ fontSize: 16 }}>Open one phone as the field technician and one as the checker. Print the tag labels or read them off a screen, then say the wrong one on purpose.</p>
            <div className="row muted" style={{ gap: 8, fontSize: 13 }}><a href="/labels">Print tag labels</a><span>·</span><a href="/proof">How it decides</a></div>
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
                      <input className="input grow" style={{ minWidth: 140 }} type={code === DEMO_CREW_CODE ? 'text' : 'password'} value={code} onChange={e => setCode(e.target.value)} placeholder="Crew code" aria-describedby="demo-code-hint" />
                    </div>
                    {code === DEMO_CREW_CODE ? <div id="demo-code-hint" className="faint" style={{ fontSize: 12.5 }}>Demo crew code is filled in</div> : null}
                    <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !code} type="submit">Join as {r.title.toLowerCase()} <ArrowRight size={14} /></button>
                    {err ? <div style={{ color: 'var(--hold-ink)', fontSize: 13 }}>{err}</div> : null}
                  </form>
                ) : null}
              </div>
            ))}
          </div>
        </section>

        <footer className="lp-foot"><Brand /><span>Build with Google Gemini 2026</span><div className="grow" /><span>Unit 3 cooling water bay is synthetic site data for the prototype.</span></footer>
      </div>
    </div>
  );
}
