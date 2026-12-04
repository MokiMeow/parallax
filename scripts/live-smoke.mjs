// One real Gemini Live session through the relay: streams a WAV clip as microphone audio and prints what happened.
// Usage: node scripts/live-smoke.mjs <wav> <role> [crewCode] [adminKey] [--no-reset]
// Keeps API use small: one session, one clip, closes itself.
import { readFileSync } from 'node:fs';
const [wav, role = 'field', crew = 'parallax-demo', admin = 'local-admin', flag] = process.argv.slice(2);
const base = 'http://127.0.0.1:8080';
if (!wav) { console.error('usage: live-smoke.mjs <wav> <role>'); process.exit(2); }
if (flag !== '--no-reset') await fetch(`${base}/api/admin/reset`, { method: 'POST', headers: { 'x-admin-key': admin } });
const { token } = await (await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role, displayName: role === 'stores' ? 'Imran' : 'Ravi', crewCode: crew }) })).json();
const buf = readFileSync(wav);
const dataAt = buf.indexOf('data') + 8; // skip the WAV header
const pcm = buf.subarray(dataAt);
const t0 = Date.now();
const ms = () => String(Date.now() - t0).padStart(6);
const ws = new WebSocket(`ws://127.0.0.1:8080/live?token=${encodeURIComponent(token)}&order=WO-1042`);
ws.binaryType = 'arraybuffer';
let audioBytes = 0; let firstAudio = 0; let speechEnd = 0;
const done = new Promise(res => {
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') { audioBytes += ev.data.byteLength; if (!firstAudio && speechEnd) { firstAudio = Date.now(); console.log(ms(), 'first model audio', firstAudio - speechEnd, 'ms after end of speech'); } return; }
    const m = JSON.parse(ev.data);
    if (m.t === 'order') return;
    if (m.t === 'transcript') return void console.log(ms(), m.who.padEnd(6), m.text);
    console.log(ms(), m.t.padEnd(14), JSON.stringify(m).slice(0, 260));
    if (m.t === 'ready') void stream();
    if (m.t === 'error' || m.t === 'gemini_closed') res();
  };
  ws.onclose = () => res();
  setTimeout(res, 35000);
});
async function stream() {
  const chunk = 1280; // 40 ms at 16 kHz, 16-bit
  for (let i = 0; i < pcm.length; i += chunk) { ws.send(pcm.subarray(i, i + chunk)); await new Promise(r => setTimeout(r, 40)); }
  speechEnd = Date.now(); console.log(ms(), 'end of speech');
  const silence = Buffer.alloc(chunk);
  for (let i = 0; i < 60; i++) { ws.send(silence); await new Promise(r => setTimeout(r, 40)); }
}
await done;
ws.close();
const o = await (await fetch(`${base}/api/orders/WO-1042`)).json();
console.log('model audio received:', (audioBytes / 48000).toFixed(1), 's');
console.log('order rev', o.revision, '| observations', JSON.stringify(o.observations), '| holds', o.holds.map(h => h.code).join(',') || 'none', '| reservation', o.reservation?.sku ?? '-', o.reservation?.state ?? '');
