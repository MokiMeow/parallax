import { useEffect, useRef, useState } from 'react';
import { Camera, Ear, Microphone, MicrophoneSlash, PaperPlaneRight, Stop, Waveform } from '@phosphor-icons/react';
import { ToolCallCard } from '../vendor/affectui/tool-call-card';
import { pct, type useLive } from '../lib/useLive';
import { Meter, Typewriter } from './instrument';
import { ReplyPicker } from './ReplyPicker';

type Live = ReturnType<typeof useLive>;
const TOOL_LABEL: Record<string, string> = {
  report_observation: 'Report asset', confirm_asset: 'Confirm asset', request_spare: 'Request spare', record_progress: 'Record progress',
  capture_evidence: 'Capture evidence', submit_for_review: 'Submit for review', hold_job: 'Hold', resume_job: 'Resume',
  read_back_sku: 'Read back SKU', recall_conversation: 'Recall words', ask_record: 'Ask the record', confirm_reservation: 'Reserve kit', reaffirm_reservation: 'Reaffirm kit', release_reservation: 'Release kit',
};
const s2 = (ms?: number) => (ms === undefined ? '--' : (ms / 1000).toFixed(2));

/** Phone only: the talk control stays under the thumb, whatever is scrolled into view. */
export function PhoneDock({ live, onStart }: { live: Live; onStart: () => void }) {
  const { state, levels, tx } = live;
  const on = state === 'live' || state === 'connecting';
  const lvl = Math.min(1, (levels.speaking ? levels.spk : levels.mic) * 2.2);
  const last = [...tx].reverse().find(t => t.kind !== 'sys');
  return (
    <div className="dock phone-only">
      <button className={`orb sm ${on ? (levels.speaking ? 'speaking' : '') : 'off'}`} style={{ ['--lvl' as string]: on ? lvl : 0 }} onClick={() => (on ? live.stop() : onStart())} aria-label={on ? 'Stop session' : 'Start talking'} title={on ? 'Stop session' : 'Start talking'}>
        {on ? (levels.speaking ? <Waveform size={24} weight="bold" /> : <Microphone size={24} weight="fill" />) : <Microphone size={24} />}
      </button>
      <div className="grow col" style={{ gap: 4, minWidth: 0 }}>
        <div className="row" style={{ gap: 8, justifyContent: 'space-between', minWidth: 0 }}>
          <span className="label">{state === 'live' ? (levels.speaking ? 'Gemini speaking' : 'Listening') : state === 'connecting' ? 'Connecting' : state === 'error' ? 'Error' : 'Tap to talk'}</span>
          <ReplyPicker live={live} compact />
        </div>
        <div className="dock-line">{state === 'error' ? live.detail : last ? last.text : 'Speak any language. Interrupt any time.'}</div>
      </div>
      <Meter level={on ? lvl : 0} active={on} cols={8} rows={5} />
    </div>
  );
}

export function LivePanel({ live, onStart, hint }: { live: Live; onStart: () => void; hint: string }) {
  const { state, levels, tx, tools, replyMs, interrupts } = live;
  const on = state === 'live' || state === 'connecting';
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState('');
  const txRef = useRef<HTMLDivElement>(null);
  useEffect(() => { txRef.current?.scrollTo({ top: txRef.current.scrollHeight }); }, [tx]);
  const lvl = Math.min(1, (levels.speaking ? levels.spk : levels.mic) * 2.2);
  const toolMs = tools.map(t => t.latencyMs).filter((v): v is number => typeof v === 'number');
  const status = state === 'live' ? (levels.speaking ? 'Gemini speaking' : 'Listening') : state === 'connecting' ? 'Connecting' : state === 'error' ? 'Error' : 'Standby';

  return (
    <div className="panel scan">
      <div className="panel-h">
        <Waveform size={13} /> Gemini Live
        <div className="grow" />
        <ReplyPicker live={live} />
        <span className={`pill ${state === 'live' ? 'live' : state === 'error' ? 'hold' : 'plain'}`}>{status}</span>
      </div>
      <div className="panel-b row" style={{ gap: 20, alignItems: 'center', paddingTop: 18 }}>
        <button className={`orb ${on ? (levels.speaking ? 'speaking' : '') : 'off'}`} style={{ ['--lvl' as string]: on ? lvl : 0 }} onClick={() => (on ? live.stop() : onStart())} aria-label={on ? 'Stop session' : 'Start talking'} title={on ? 'Stop session' : 'Start talking'}>
          {on ? <span className="ring" /> : null}
          {on ? (levels.speaking ? <Waveform size={30} weight="bold" /> : <Microphone size={30} weight="fill" />) : <Microphone size={30} />}
        </button>
        <div className="grow col" style={{ gap: 10 }}>
          <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--display)' }}>{on ? (levels.speaking ? 'Talk over it any time. It stops and listens.' : 'Speak naturally, in English, Hindi, Kannada, Tamil or Telugu.') : 'Tap to start talking'}</div>
          <Meter level={on ? lvl : 0} active={on} />
          <div className="muted" style={{ fontSize: 12.5 }}>{state === 'error' ? live.detail : hint}</div>
        </div>
        {on ? (
          <div className="col" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => { const m = !muted; setMuted(m); if (live.client.current) live.client.current.muted = m; }}>{muted ? <MicrophoneSlash size={14} /> : <Microphone size={14} />}{muted ? 'Muted' : 'Mute'}</button>
            <button className="btn sm ghost" onClick={() => live.stop()}><Stop size={14} />End</button>
          </div>
        ) : null}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
        {[
          ['Reply p50', s2(pct(replyMs, 50)), 's', 'End of your speech to first Gemini audio'],
          ['Reply p95', s2(pct(replyMs, 95)), 's', '95th percentile reply latency'],
          ['Action p50', s2(pct(toolMs, 50)), 's', 'End of speech to a validated, committed action'],
          ['Barge-ins', String(interrupts), '', 'Times you interrupted Gemini mid-sentence'],
        ].map(([k, v, u, title], i) => (
          <div key={k} title={title} style={{ padding: '10px 14px', borderLeft: i ? '1px solid var(--line)' : undefined }}>
            <div className="label">{k}</div>
            <div className="dotnum" style={{ fontSize: v === '--' ? 14 : 22, marginTop: v === '--' ? 10 : 4, color: v === '--' ? 'var(--faint)' : undefined }}>{v === '--' ? 'Not yet' : v}{u && v !== '--' ? <span className="u">{u}</span> : null}</div>
          </div>
        ))}
      </div>
      <div className="tx" ref={txRef} aria-live="polite">
        {tx.length === 0 ? <div className="sys">Conversation appears here, in the language spoken</div> : null}
        {tx.map(t => (t.kind === 'g' ? <div key={t.id} className="g"><Typewriter text={t.text} /></div> : <div key={t.id} className={t.kind}>{t.text}</div>))}
      </div>
      {on ? (
        <form className="row" style={{ padding: '0 16px 14px' }} onSubmit={e => { e.preventDefault(); if (text.trim()) { live.client.current?.say(text.trim()); setText(''); } }}>
          <input className="input grow" style={{ height: 36 }} value={text} onChange={e => setText(e.target.value)} placeholder="Too loud? Type to Gemini instead" />
          <button className="btn sm" style={{ height: 38, width: 38, padding: 0 }} type="submit" aria-label="Send" title="Send"><PaperPlaneRight size={14} /></button>
        </form>
      ) : null}
      {tools.length ? (
        <>
          <div className="panel-h" style={{ borderTop: '1px solid var(--line)', paddingBottom: 10, paddingTop: 14 }}>Gemini proposed · Parallax checked<div className="grow" /><span className="sub" style={{ fontSize: 12.5 }}>{tools.filter(t => !t.ok).length} blocked</span></div>
          <div className="col" style={{ gap: 8, padding: '0 16px 16px' }}>
            {tools.map(t => (
              <div key={t.id} className="col" style={{ gap: 4 }}>
                <ToolCallCard name={t.name} summary={TOOL_LABEL[t.name] ? `${TOOL_LABEL[t.name]} · ${t.ok ? t.message : t.code}` : t.message} status={t.ok ? 'success' : 'error'} error={t.ok ? undefined : `${t.code} · ${t.message}`} duration={t.latencyMs} />
                {t.heard && t.heard.status !== 'no_id_heard' ? (
                  <div className="row" style={{ gap: 7, fontSize: 12, padding: '0 4px' }}>
                    <Ear size={13} color={t.heard.status === 'agrees' ? 'var(--ok)' : 'var(--hold)'} />
                    <span className="muted">Heard</span><span className="mono ink">{t.heard.heard.join(' > ')}</span>
                    <span className="muted">· proposed</span><span className="mono" style={{ color: t.heard.status === 'agrees' ? 'var(--display)' : 'var(--hold-ink)' }}>{t.heard.arg}</span>
                    <span style={{ color: t.heard.status === 'agrees' ? 'var(--ok-ink)' : 'var(--hold-ink)' }}>{t.heard.status === 'agrees' ? 'agrees' : 'held'}</span>
                  </div>
                ) : null}
                {t.camera && t.camera.status !== 'unavailable' ? (
                  <div className="row" style={{ gap: 7, fontSize: 12, padding: '0 4px' }}>
                    <Camera size={13} color={t.camera.status === 'agrees' ? 'var(--ok)' : 'var(--hold)'} />
                    <span className="muted">Camera read</span><span className="mono" style={{ color: t.camera.status === 'agrees' ? 'var(--display)' : 'var(--hold-ink)' }}>{t.camera.ids.join(', ') || 'no tag'}</span>
                    <span style={{ color: t.camera.status === 'agrees' ? 'var(--ok-ink)' : 'var(--hold-ink)' }}>{t.camera.status === 'agrees' ? 'matches' : 'held'}</span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
