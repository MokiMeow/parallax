import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveClient, type LiveEvent } from './live';
import type { WorkOrder } from './api';

export interface TxItem { id: number; kind: 'u' | 'g' | 'sys'; text: string; closed?: boolean }
export interface VisionRead { ids: string[]; status: 'agrees' | 'disagrees' | 'unreadable' | 'unavailable'; ms?: number; at: number }
export interface ToolItem { id: number; name: string; ok: boolean; code: string; message: string; latencyMs?: number; heard?: { status: string; heard: string[]; arg: string }; camera?: VisionRead }

/** Live session state shared by the worker and stores screens. */
export function useLive(token: string | undefined, orderId: string) {
  const client = useRef<LiveClient | null>(null);
  const [state, setState] = useState<'idle' | 'connecting' | 'live' | 'closed' | 'error'>('idle');
  const [detail, setDetail] = useState('');
  const [order, setOrder] = useState<WorkOrder | undefined>();
  const [tx, setTx] = useState<TxItem[]>([]);
  const [tools, setTools] = useState<ToolItem[]>([]);
  const [replyMs, setReplyMs] = useState<number[]>([]);
  const [levels, setLevels] = useState({ mic: 0, spk: 0, speaking: false });
  const [interrupts, setInterrupts] = useState(0);
  const seq = useRef(0);
  const pendingHeard = useRef<ToolItem['heard']>(undefined);
  const pendingVision = useRef<VisionRead | undefined>(undefined);
  const [vision, setVision] = useState<VisionRead | undefined>();
  const [stopped, setStopped] = useState<{ word?: string; at: number } | undefined>();

  const push = (kind: TxItem['kind'], text: string) => setTx(prev => {
    const last = prev.at(-1);
    // Transcripts arrive in fragments: append to the open bubble of the same speaker.
    if (last && last.kind === kind && kind !== 'sys' && !last.closed) return [...prev.slice(0, -1), { ...last, text: last.text + text }];
    return [...prev.slice(-60), { id: ++seq.current, kind, text }];
  });
  const closeBubble = () => setTx(prev => { const last = prev.at(-1); return last && last.kind !== 'sys' ? [...prev.slice(0, -1), { ...last, closed: true }] : prev; });

  const onEvent = useCallback((e: LiveEvent) => {
    switch (e.t) {
      case 'order': setOrder(e.order); break;
      case 'transcript': push(e.who === 'user' ? 'u' : 'g', e.text); break;
      case 'turn_complete': closeBubble(); break;
      case 'interrupted': setInterrupts(n => n + 1); closeBubble(); push('sys', 'You interrupted. Gemini stopped and is listening.'); break;
      case 'latency': setReplyMs(prev => [...prev.slice(-49), e.ms]); break;
      case 'vision': { const v = { ids: e.ids, status: e.status, ms: e.ms, at: Date.now() }; pendingVision.current = v; setVision(v); break; }
      case 'heard': pendingHeard.current = { status: e.status, heard: e.heard, arg: e.arg }; break;
      case 'tool': {
        const heard = pendingHeard.current; pendingHeard.current = undefined;
        const camera = pendingVision.current; pendingVision.current = undefined;
        setTools(prev => [{ id: ++seq.current, name: e.name, ok: e.result.ok, code: e.result.code, message: e.result.message, latencyMs: e.latencyMs, heard, camera }, ...prev].slice(0, 30));
        break;
      }
      case 'stopped':
        if (e.ok) { setStopped({ word: e.word, at: Date.now() }); push('sys', 'Stopped by voice. The job is on hold.'); } else push('sys', e.message ?? 'The stop could not be recorded.');
        break;
      case 'error': push('sys', e.message); setDetail(e.message); break;
      case 'reconnecting': push('sys', 'Connection to Gemini dropped. Resuming the same session...'); setState('connecting'); break;
      case 'resumed': push('sys', 'Resumed. Gemini still has the conversation.'); setState('live'); break;
      case 'gemini_closed': push('sys', 'Gemini session ended. Start again to continue.'); setState('closed'); break;
      default: break;
    }
  }, []);

  const start = useCallback(async (video?: HTMLVideoElement) => {
    if (!token) return;
    client.current?.stop();
    const c = new LiveClient({ onEvent, onLevels: (mic, spk, speaking) => setLevels({ mic, spk, speaking }), onState: (s, d) => { setState(s); if (d) setDetail(d); } });
    client.current = c;
    try { await c.start(token, orderId, video); } catch (e) { setState('error'); setDetail((e as Error).message || 'Microphone or camera permission was denied.'); }
  }, [token, orderId, onEvent]);

  const stop = useCallback(() => { client.current?.stop(); client.current = null; setState('idle'); }, []);
  useEffect(() => () => client.current?.stop(), []);

  return { stopped, vision, state, detail, order, setOrder, tx, tools, replyMs, levels, interrupts, start, stop, client };
}

export function pct(values: number[], p: number): number | undefined {
  if (!values.length) return undefined;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
