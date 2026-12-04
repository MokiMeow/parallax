// Mic capture: downsample to 16 kHz mono PCM16 and post ~40 ms chunks. Also posts the input level.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.buf = new Int16Array(640);
    this.n = 0;
    this.pos = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let peak = 0;
    for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
    // Simple decimation with averaging between output samples.
    while (this.pos < ch.length) {
      const i0 = Math.floor(this.pos);
      const i1 = Math.min(ch.length, Math.floor(this.pos + this.ratio));
      let sum = 0, cnt = 0;
      for (let i = i0; i < Math.max(i1, i0 + 1); i++) { sum += ch[i]; cnt++; }
      const v = Math.max(-1, Math.min(1, sum / cnt));
      this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.buf.length) {
        this.port.postMessage({ pcm: this.buf.buffer, level: peak }, [this.buf.buffer]);
        this.buf = new Int16Array(640);
        this.n = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor('parallax-capture', Capture);
