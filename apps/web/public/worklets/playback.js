// Playback of 24 kHz PCM16 from Gemini. "flush" drops queued audio instantly when the person interrupts.
class Playback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.cur = null;
    this.off = 0;
    this.tick = 0;
    this.port.onmessage = e => {
      if (e.data === 'flush') { this.queue = []; this.cur = null; this.off = 0; return; }
      const pcm = new Int16Array(e.data);
      const f = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 0x8000;
      this.queue.push(f);
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    let peak = 0;
    for (let i = 0; i < out.length; i++) {
      if (!this.cur || this.off >= this.cur.length) { this.cur = this.queue.shift() || null; this.off = 0; }
      const v = this.cur ? this.cur[this.off++] : 0;
      out[i] = v;
      const a = Math.abs(v); if (a > peak) peak = a;
    }
    if (++this.tick % 4 === 0) this.port.postMessage({ level: peak, playing: !!this.cur || this.queue.length > 0 });
    return true;
  }
}
registerProcessor('parallax-playback', Playback);
