import { getReply, type ReplyLang } from './reply';
import type { Result, WorkOrder } from './api';

export type LiveEvent =
  | { t: 'ready'; model: string; backend: string }
  | { t: 'order'; order: WorkOrder }
  | { t: 'transcript'; who: 'user' | 'model'; text: string }
  | { t: 'interrupted' }
  | { t: 'turn_complete' }
  | { t: 'latency'; kind: 'reply'; ms: number }
  | { t: 'tool'; name: string; args: Record<string, unknown>; result: Result & { revision?: number; status?: string }; latencyMs?: number }
  | { t: 'heard'; tool: string; arg: string; heard: string[]; status: 'agrees' | 'no_id_heard' | 'disagrees'; transcript: string }
  | { t: 'error'; message: string }
  | { t: 'gemini_closed'; code: number; reason: string }
  | { t: 'reconnecting'; attempt: number }
  | { t: 'resumed' }
  | { t: 'vision'; ids: string[]; status: 'agrees' | 'disagrees' | 'unreadable' | 'unavailable'; ms?: number }
  | { t: 'stopped'; ok: boolean; already?: boolean; word?: string; message?: string }
  | { t: 'go_away' };

export interface LiveHandlers {
  onEvent: (e: LiveEvent) => void;
  onLevels: (mic: number, speaker: number, speaking: boolean) => void;
  onState: (s: 'connecting' | 'live' | 'closed' | 'error', detail?: string) => void;
}

/** Owns the mic, camera, speaker and the WebSocket to the Parallax relay. */
export class LiveClient {
  private ws?: WebSocket;
  private micCtx?: AudioContext;
  private outCtx?: AudioContext;
  private playNode?: AudioWorkletNode;
  private mic?: MediaStream;
  private cam?: MediaStream;
  private frameTimer?: number;
  private canvas = document.createElement('canvas');
  private micLevel = 0;
  muted = false;

  constructor(private h: LiveHandlers) {}

  async start(token: string, orderId: string, video?: HTMLVideoElement): Promise<void> {
    this.h.onState('connecting');
    this.mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (video) {
      try {
        this.cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 }, height: { ideal: 720 } } });
        video.srcObject = this.cam; video.muted = true; await video.play().catch(() => undefined);
      } catch { /* camera optional: scan or speech still work */ }
    }
    this.micCtx = new AudioContext();
    this.outCtx = new AudioContext({ sampleRate: 24000 });
    await this.micCtx.audioWorklet.addModule('/worklets/capture.js');
    await this.outCtx.audioWorklet.addModule('/worklets/playback.js');
    const src = this.micCtx.createMediaStreamSource(this.mic);
    const cap = new AudioWorkletNode(this.micCtx, 'parallax-capture');
    src.connect(cap);
    this.playNode = new AudioWorkletNode(this.outCtx, 'parallax-playback');
    this.playNode.connect(this.outCtx.destination);
    this.playNode.port.onmessage = (e: MessageEvent<{ level: number; playing: boolean }>) => this.h.onLevels(this.micLevel, e.data.level, e.data.playing);

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/live?token=${encodeURIComponent(token)}&order=${encodeURIComponent(orderId)}&reply=${getReply()}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = ev => {
      if (ev.data instanceof ArrayBuffer) { this.playNode?.port.postMessage(ev.data, [ev.data]); return; }
      const e = JSON.parse(String(ev.data)) as LiveEvent;
      if (e.t === 'interrupted') this.playNode?.port.postMessage('flush');
      if (e.t === 'ready') this.h.onState('live');
      if (e.t === 'error') this.h.onState('error', e.message);
      this.h.onEvent(e);
    };
    ws.onclose = () => this.h.onState('closed');
    ws.onerror = () => this.h.onState('error', 'Connection to the Parallax relay failed.');
    cap.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      this.micLevel = e.data.level;
      if (!this.muted && ws.readyState === WebSocket.OPEN) ws.send(e.data.pcm);
    };
    if (video) this.frameTimer = window.setInterval(() => this.sendFrame(video), 1000);
  }

  private sendFrame(video: HTMLVideoElement): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !video.videoWidth) return;
    const w = 768; const h = Math.round((video.videoHeight / video.videoWidth) * w);
    this.canvas.width = w; this.canvas.height = h;
    const g = this.canvas.getContext('2d'); if (!g) return;
    g.drawImage(video, 0, 0, w, h);
    const jpeg = this.canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
    if (jpeg) this.ws.send(JSON.stringify({ t: 'frame', jpeg }));
  }

  scan(asset: string): void { this.ws?.send(JSON.stringify({ t: 'scan', asset })); }
  setReply(lang: ReplyLang): void { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'reply', lang })); }
  say(text: string): void { this.ws?.send(JSON.stringify({ t: 'text', text })); }

  stop(): void {
    if (this.frameTimer) clearInterval(this.frameTimer);
    this.ws?.close();
    this.mic?.getTracks().forEach(t => t.stop());
    this.cam?.getTracks().forEach(t => t.stop());
    void this.micCtx?.close(); void this.outCtx?.close();
    this.ws = undefined;
  }
}
