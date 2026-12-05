// Playback of 24 kHz PCM16 from Gemini. "flush" drops queued audio instantly when the person interrupts.
// A short jitter buffer (about 120 ms) is filled before each reply starts, so late network packets do not
// leave gaps of silence mid-word, and the sound goes to every output channel (both ears on headphones).
const PRIME = 2880;      // samples queued before a reply starts (120 ms at 24 kHz)
const PRIME_WAIT = 7200; // start anyway after 300 ms, so a very short reply is never held back
class Playback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.queued = 0;
    this.cur = null;
    this.off = 0;
    this.tick = 0;
    this.started = false;
    this.waited = 0;
    this.port.onmessage = e => {
      if (e.data === 'flush') { this.queue = []; this.queued = 0; this.cur = null; this.off = 0; this.started = false; this.waited = 0; return; }
      const pcm = new Int16Array(e.data);
      const f = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 0x8000;
      this.queue.push(f);
      this.queued += f.length;
    };
  }
  next() {
    this.cur = this.queue.shift() || null;
    this.off = 0;
    if (this.cur) this.queued -= this.cur.length;
  }
  process(_inputs, outputs) {
    const channels = outputs[0];
    const out = channels[0];
    let peak = 0;
    if (!this.started) {
      const have = this.queued + (this.cur ? this.cur.length - this.off : 0);
      if (have > 0) this.waited += out.length;
      if (have >= PRIME || (have > 0 && this.waited >= PRIME_WAIT)) { this.started = true; this.waited = 0; }
    }
    for (let i = 0; i < out.length; i++) {
      let v = 0;
      if (this.started) {
        if (!this.cur || this.off >= this.cur.length) this.next();
        if (this.cur) v = this.cur[this.off++];
        else this.started = false; // reply finished or ran dry: prime again before the next audio
      }
      out[i] = v;
      const a = Math.abs(v); if (a > peak) peak = a;
    }
    for (let c = 1; c < channels.length; c++) channels[c].set(out);
    if (++this.tick % 4 === 0) this.port.postMessage({ level: peak, playing: !!this.cur || this.queue.length > 0 });
    return true;
  }
}
registerProcessor('parallax-playback', Playback);
