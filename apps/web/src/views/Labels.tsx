import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

// Printable props for the demo: two lookalike pump tags and the spare part tags. Each has a QR code for the scan fallback.
const LABELS = [
  { id: 'B-12', title: 'Cooling water pump', note: 'Unit 3 · Bay 1' },
  { id: 'B-21', title: 'Cooling water pump', note: 'Unit 3 · Bay 1' },
  { id: 'SK-12', title: 'Mechanical seal kit 45 mm', note: 'Fits B-12' },
  { id: 'SK-21', title: 'Mechanical seal kit 50 mm', note: 'Fits B-21' },
];

export function Labels() {
  const [qr, setQr] = useState<Record<string, string>>({});
  useEffect(() => { void Promise.all(LABELS.map(async l => [l.id, await QRCode.toDataURL(`PARALLAX:${l.id}`, { margin: 1, width: 240 })] as const)).then(x => setQr(Object.fromEntries(x))); }, []);
  return (
    <div style={{ background: '#fff', color: '#111', minHeight: '100vh', padding: 24 }}>
      <style>{'@media print { .noprint { display: none } @page { margin: 12mm } } .lbl-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px } .lbl-card { display: flex; gap: 18px; align-items: center } @media screen and (max-width: 700px) { .lbl-grid { grid-template-columns: minmax(0, 1fr) } .lbl-card { gap: 12px !important; padding: 12px !important } .lbl-id { font-size: 44px !important } .lbl-card img { width: 88px; height: 88px } }'}</style>
      <div className="noprint row" style={{ marginBottom: 16 }}><b>Parallax demo labels</b><span style={{ color: '#666' }}>Point the phone camera at a tag on this screen, or print and tape them to props. Synthetic IDs only.</span><div className="grow" /><button className="btn" style={{ background: '#111', color: '#fff' }} onClick={() => window.print()}>Print</button></div>
      <div className="lbl-grid">
        {LABELS.map(l => (
          <div key={l.id} className="lbl-card" style={{ border: '3px solid #111', borderRadius: 14, padding: 18, breakInside: 'avoid' }}>
            {qr[l.id] ? <img src={qr[l.id]} width={120} height={120} alt={`QR ${l.id}`} /> : <div style={{ width: 120, height: 120 }} />}
            <div style={{ minWidth: 0 }}>
              <div className="lbl-id" style={{ fontFamily: 'var(--mono)', fontSize: 64, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' }}>{l.id}</div>
              <div style={{ fontSize: 16, marginTop: 8, fontWeight: 600 }}>{l.title}</div>
              <div style={{ fontSize: 13, color: '#555' }}>{l.note}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
