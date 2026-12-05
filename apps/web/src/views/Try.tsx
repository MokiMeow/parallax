import { useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowRight, Binoculars, CircleNotch, Microphone, Monitor, Warning } from '@phosphor-icons/react';
import QRCode from 'qrcode';
import { Brand } from '../components/ui';
import { DEMO_NAMES, DEMO_TITLES, isDemoRole, joinDemo, joinErrorText, resetDemoPublic, type DemoRole } from '../lib/demo';

type Phase = 'idle' | 'joining' | 'error';

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { void QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setSrc).catch(() => undefined); }, [url]);
  return src ? <img className="try-qr" src={src} width={156} height={156} alt={`QR code for ${url}`} /> : <div className="try-qr" style={{ width: 156, height: 156 }} />;
}

export function Try() {
  const asParam = new URLSearchParams(location.search).get('as');
  const auto = isDemoRole(asParam) ? asParam : undefined;
  const [phase, setPhase] = useState<Phase>(auto ? 'joining' : 'idle');
  const [target, setTarget] = useState<DemoRole | undefined>(auto);
  const [err, setErr] = useState('');
  const [reset, setReset] = useState<{ busy: boolean; ok?: boolean; message?: string }>({ busy: false });
  const started = useRef(false);
  const checkerUrl = `${location.origin}/try?as=checker`;

  async function join(role: DemoRole, replace = false) {
    setTarget(role); setPhase('joining'); setErr('');
    try { await joinDemo(role, { replace }); } catch (e) { setErr(joinErrorText(e)); setPhase('error'); }
  }
  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true; void join(auto, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startFresh() {
    setReset({ busy: true });
    const r = await resetDemoPublic();
    setReset({ busy: false, ok: r.ok, message: r.message });
  }

  if (phase !== 'idle') {
    return (
      <>
        <div className="topbar"><Brand sub="Try it" /></div>
        <div className="page try-state">
          <div className="panel panel-b try-join" role={phase === 'error' ? 'alert' : 'status'}>
            {phase === 'joining' ? (
              <>
                <CircleNotch size={26} className="spin" color="var(--accent)" />
                <div className="try-join-t">Joining the demo crew...</div>
                <div className="muted">Opening the {target ? DEMO_TITLES[target].toLowerCase() : 'demo'} screen as {target ? DEMO_NAMES[target] : 'a crew member'}.</div>
              </>
            ) : (
              <>
                <Warning size={26} color="var(--hold)" weight="fill" />
                <div className="try-join-t">Could not join the demo</div>
                <div className="muted">{err}</div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button className="btn primary" onClick={() => target && void join(target, !!auto)}><ArrowClockwise size={15} />Try again</button>
                  <a className="btn" href="/try">Back to start</a>
                </div>
              </>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="topbar"><Brand sub="Try it" /><div className="grow" /><a className="btn ghost sm" href="/">About Parallax</a></div>
      <div className="page try-page">
        <div className="col" style={{ gap: 10, marginBottom: 22 }}>
          <span className="lp-eyebrow" style={{ fontFamily: 'var(--mono)', fontSize: 12, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--muted)' }}>No sign-up, no typing</span>
          <h1 className="try-h">Try Parallax in two minutes</h1>
          <p className="muted try-lead">One phone is enough. Add a second phone to see two people disagree and the job stop.</p>
        </div>

        <div className="try-grid">
          <section className="panel try-card">
            <span className="try-n">1</span>
            <div className="try-ic"><Microphone size={20} weight="fill" /></div>
            <h2>Talk to it on this phone</h2>
            <p className="muted">You join as {DEMO_NAMES.field}, the field technician. Tap the mic and say which pump you are at. {DEMO_NAMES.checker}, a demo checker, works the same job from her side.</p>
            <button className="btn accent lg try-cta" onClick={() => void join('field')}>Start as field technician <ArrowRight size={16} /></button>
          </section>

          <section className="panel try-card">
            <span className="try-n">2</span>
            <div className="try-ic"><Binoculars size={20} weight="fill" /></div>
            <h2>Add the checker on a second phone</h2>
            <p className="muted">Scan this with a second phone. It joins as {DEMO_NAMES.checker}, the checker. No second phone? Open it here.</p>
            <div className="try-qr-row"><Qr url={checkerUrl} /><span className="mono faint try-url">{checkerUrl.replace(/^https?:\/\//, '')}</span></div>
            <button className="btn lg try-cta" onClick={() => void join('checker')}>Open as checker here <ArrowRight size={16} /></button>
          </section>

          <section className="panel try-card">
            <span className="try-n">3</span>
            <div className="try-ic"><Monitor size={20} weight="fill" /></div>
            <h2>Watch the control room</h2>
            <p className="muted">See the order, the two reads and any hold change live as you talk. Open it on a laptop or a third screen.</p>
            <a className="btn lg try-cta" href="/board">Open the control room <ArrowRight size={16} /></a>
            <a className="try-sec desk-only" href="/demo">Watch the 90 second story <ArrowRight size={13} /></a>
            <a className="try-sec" href="/labels" target="_blank" rel="noopener">Pump tags to show the camera <ArrowRight size={13} /></a>
          </section>
        </div>

        <div className="try-foot">
          <div className="try-note">
            <Microphone size={16} />
            <span>Needs Chrome or Safari. Allow the microphone and camera when asked. To try the camera, open the <a href="/labels" target="_blank" rel="noopener">pump tags</a> on a laptop and point the phone at B-12.</span>
          </div>
          <div className="try-fresh">
            <div className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="ink" style={{ fontWeight: 500, fontSize: 13.5 }}>Something looks stuck?</span>
              <span className="muted" style={{ fontSize: 12.5 }}>Start fresh resets the demo job for everyone who is trying it right now.</span>
            </div>
            <button className="btn sm" onClick={() => void startFresh()} disabled={reset.busy}>{reset.busy ? <CircleNotch size={14} className="spin" /> : <ArrowClockwise size={14} />}Start fresh</button>
          </div>
          {reset.message ? <div role="status" className="try-res" style={{ color: reset.ok ? 'var(--ok-ink)' : 'var(--hold-ink)' }}>{reset.message}</div> : null}
        </div>
      </div>
    </>
  );
}
