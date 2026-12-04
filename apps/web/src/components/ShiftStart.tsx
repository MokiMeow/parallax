import { useEffect, useRef, useState } from 'react';
import { ChatCircleText, Play, SpinnerGap, Stop, SunHorizon } from '@phosphor-icons/react';
import { fetchHandoverNote, fetchHandoverSpeech, LANGS, type HandoverNote, type Lang } from '../lib/api';
import type { useLive } from '../lib/useLive';
import { Led } from './instrument';

type Live = ReturnType<typeof useLive>;
const QUESTIONS = ['Why is WO-1043 on hold?', 'Who reserved SK-12?', 'What did Anjali say about the tag?'];

/**
 * Start of shift: hear the handover in your language, then ask the last shift. A question is sent as a text turn
 * on the open Live session; if there is none, the session starts first and the question follows when it is ready.
 */
export function ShiftStart({ live, startLive }: { live: Live; startLive: () => void }) {
  const [lang, setLang] = useState<Lang>('en');
  const [phase, setPhase] = useState<'idle' | 'writing' | 'loading' | 'playing'>('idle');
  const [err, setErr] = useState('');
  const [note, setNote] = useState<HandoverNote | undefined>();
  const [pending, setPending] = useState<string | undefined>();
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const release = () => { audio.current?.pause(); audio.current = null; if (url.current) { URL.revokeObjectURL(url.current); url.current = null; } };
  useEffect(() => release, []);

  const play = async () => {
    if (phase === 'playing') { release(); setPhase('idle'); return; }
    setErr(''); setPhase('writing');
    try {
      const n = await fetchHandoverNote(lang); setNote(n); setPhase('loading');
      const u = await fetchHandoverSpeech(lang, n.text);
      release(); url.current = u;
      const a = new Audio(u); audio.current = a;
      a.onended = () => { release(); setPhase('idle'); };
      await a.play(); setPhase('playing');
    } catch (e) { release(); setErr((e as Error).message); setPhase('idle'); }
  };

  const ask = (q: string) => {
    if (live.state === 'live') { live.client.current?.say(q); return; }
    setPending(q);
    if (live.state !== 'connecting') startLive();
  };
  useEffect(() => {
    if (pending && live.state === 'live') { live.client.current?.say(pending); setPending(undefined); }
    else if (pending && (live.state === 'error' || live.state === 'closed')) setPending(undefined);
  }, [pending, live.state, live.client]);

  const busy = phase === 'writing' || phase === 'loading';
  return (
    <div className="panel">
      <div className="panel-h"><SunHorizon size={14} />Start of shift<div className="grow" />
        <div className="tabs" role="tablist" aria-label="Handover language">{LANGS.map(l => <button key={l.id} role="tab" aria-selected={lang === l.id} className={`tab ${lang === l.id ? 'on' : ''}`} onClick={() => { release(); setPhase('idle'); setLang(l.id); setNote(undefined); setErr(''); }}>{l.label}</button>)}</div>
      </div>
      <div className="panel-b col" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <button className="btn accent" disabled={busy} onClick={() => void play()} aria-label={phase === 'playing' ? 'Stop the handover' : 'Play the handover'}>
            {busy ? <SpinnerGap size={15} style={{ animation: 'spin 1s linear infinite' }} /> : phase === 'playing' ? <Stop size={15} weight="fill" /> : <Play size={15} weight="fill" />}
            {phase === 'writing' ? 'Writing the note' : phase === 'loading' ? 'Preparing voice' : phase === 'playing' ? 'Stop' : 'Play handover'}
          </button>
          <span className="muted" style={{ fontSize: 13 }}>What the last shift left, spoken from the record.</span>
        </div>
        {err ? <div className="row" style={{ color: 'var(--hold-ink)', fontSize: 13 }} role="alert"><Led kind="hold" />{err}</div> : null}
        {note ? <div className="note" lang={lang} style={{ fontSize: 13 }}>{note.text}</div> : null}
        <div className="col" style={{ gap: 8 }}>
          <span className="label">Ask the last shift</span>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {QUESTIONS.map(q => (
              <button key={q} className="btn sm" disabled={pending !== undefined} onClick={() => ask(q)}><ChatCircleText size={14} />{q}</button>
            ))}
          </div>
          <span className="faint" style={{ fontSize: 12 }}>{pending ? 'Starting the voice session, then asking.' : live.state === 'live' ? 'Sent to the open voice session.' : 'Tapping a question starts the voice session.'}</span>
        </div>
      </div>
    </div>
  );
}
