import { useEffect, useRef, useState } from 'react';
import { Check, Ear, Microphone, MicrophoneSlash, PaperPlaneRight, Stop, Waveform, X } from '@phosphor-icons/react';
import { pct, type useLive } from '../lib/useLive';

type Live = ReturnType<typeof useLive>;
const TOOL_LABEL: Record<string, string> = {
  report_observation: 'Report asset', confirm_asset: 'Confirm asset', request_spare: 'Request spare', record_progress: 'Record progress',
  capture_evidence: 'Capture evidence', submit_for_review: 'Submit for review', hold_job: 'Hold', resume_job: 'Resume',
  read_back_sku: 'Read back SKU', confirm_reservation: 'Reserve kit', reaffirm_reservation: 'Reaffirm kit', release_reservation: 'Release kit',
};

export function LivePanel({ live, onStart, hint }: { live: Live; onStart: () => void; hint: string }) {
  const { state, levels, tx, tools, replyMs, interrupts } = live;
  const on = state === 'live' || state === 'connecting';
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState('');
  const txRef = useRef<HTMLDivElement>(null);
  useEffect(() => { txRef.current?.scrollTo({ top: txRef.current.scrollHeight }); }, [tx]);
  const lvl = Math.min(1, (levels.speaking ? levels.spk : levels.mic) * 2.2);
  const toolMs = tools.map(t => t.latencyMs).filter((v): v is number => typeof v === 'number');
  const p50 = pct(replyMs, 50); const p95 = pct(replyMs, 95); const t50 = pct(toolMs, 50);

  return (
    <div className="panel">
      <div className="panel-h">
        <Waveform size={14} /> Gemini Live
        <div className="grow" />
        <span className={`pill ${state === 'live' ? 'live' : state === 'error' ? 'hold' : ''}`}>{state === 'live' ? (levels.speaking ? 'Speaking' : 'Listening') : state === 'connecting' ? 'Connecting' : state === 'error' ? 'Error' : 'Off'}</span>
      </div>
      <div className="panel-b row" style={{ gap: 16, alignItems: 'center' }}>
        <button className={`orb ${on ? (levels.speaking ? 'speaking' : '') : 'off'}`} style={{ ['--lvl' as string]: on ? lvl : 0 }} onClick={() => (on ? live.stop() : onStart())} aria-label={on ? 'Stop session' : 'Start talking'}>
          {on ? (levels.speaking ? <Waveform size={30} weight="bold" /> : <Microphone size={30} weight="fill" />) : <Microphone size={30} />}
        </button>
        <div className="grow col" style={{ gap: 6 }}>
          <div style={{ fontWeight: 600 }}>{on ? (levels.speaking ? 'Gemini is speaking. Talk over it any time.' : 'Listening. Speak naturally, any language.') : 'Tap to start talking'}</div>
          <div className="muted" style={{ fontSize: 13 }}>{state === 'error' ? live.detail : hint}</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="chip accent" title="End of your speech to first Gemini audio">reply p50 {p50 !== undefined ? `${(p50 / 1000).toFixed(2)} s` : '-'}</span>
            <span className="chip" title="95th percentile reply latency">p95 {p95 !== undefined ? `${(p95 / 1000).toFixed(2)} s` : '-'}</span>
            <span className="chip" title="End of speech to validated tool call">action p50 {t50 !== undefined ? `${(t50 / 1000).toFixed(2)} s` : '-'}</span>
            {interrupts ? <span className="chip">{interrupts} interruption{interrupts > 1 ? 's' : ''}</span> : null}
          </div>
        </div>
        {on ? (
          <div className="col" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => { const m = !muted; setMuted(m); if (live.client.current) live.client.current.muted = m; }}>{muted ? <MicrophoneSlash size={14} /> : <Microphone size={14} />}{muted ? 'Muted' : 'Mute'}</button>
            <button className="btn sm ghost" onClick={() => live.stop()}><Stop size={14} />End</button>
          </div>
        ) : null}
      </div>
      <div className="sep" style={{ margin: 0 }} />
      <div className="tx" ref={txRef} aria-live="polite">
        {tx.length === 0 ? <div className="sys">Conversation appears here, in the language spoken.</div> : null}
        {tx.map(t => <div key={t.id} className={t.kind}>{t.text}</div>)}
      </div>
      {on ? (
        <form className="row" style={{ padding: '0 14px 12px' }} onSubmit={e => { e.preventDefault(); if (text.trim()) { live.client.current?.say(text.trim()); setText(''); } }}>
          <input className="input grow" style={{ height: 36 }} value={text} onChange={e => setText(e.target.value)} placeholder="Too loud? Type to Gemini instead" />
          <button className="btn sm" type="submit" aria-label="Send"><PaperPlaneRight size={14} /></button>
        </form>
      ) : null}
      {tools.length ? (
        <>
          <div className="panel-h" style={{ borderTop: '1px solid var(--line)' }}>Proposed actions · checked by Parallax</div>
          <div className="feed">
            {tools.map(t => (
              <div key={t.id} className={`feed-i ${t.ok ? 'good' : 'bad'}`}>
                <div className="ic">{t.ok ? <Check size={13} weight="bold" /> : <X size={13} weight="bold" />}</div>
                <div className="grow">
                  <div className="t">{TOOL_LABEL[t.name] ?? t.name} <span className={`chip ${t.ok ? 'ok' : 'hold'}`} style={{ marginLeft: 6 }}>{t.code}</span></div>
                  <div className="m">{t.message}</div>
                  {t.heard && t.heard.status !== 'no_id_heard' ? (
                    <div className="row" style={{ marginTop: 6, gap: 6, fontSize: 12 }}>
                      <Ear size={14} color={t.heard.status === 'agrees' ? 'var(--ok)' : 'var(--hold)'} />
                      <span className="muted">Heard</span> <span className="mono">{t.heard.heard.join(' → ')}</span>
                      <span className="muted">· Gemini proposed</span> <span className="mono">{t.heard.arg}</span>
                    </div>
                  ) : null}
                </div>
                {t.latencyMs !== undefined ? <span className="chip accent">{(t.latencyMs / 1000).toFixed(2)} s</span> : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
