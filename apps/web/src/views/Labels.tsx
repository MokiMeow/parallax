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
      <style>{'@media print { .noprint { display: none } @page { margin: 12mm } }'}</style>
      <div className="noprint row" style={{ marginBottom: 16 }}><b>Parallax demo labels</b><span style={{ color: '#666' }}>Print, cut and tape to the props. Synthetic IDs only.</span><div className="grow" /><button className="btn" style={{ background: '#111', color: '#fff' }} onClick={() => window.print()}>Print</button></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
        {LABELS.map(l => (
          <div key={l.id} style={{ border: '3px solid #111', borderRadius: 14, padding: 18, display: 'flex', gap: 18, alignItems: 'center', breakInside: 'avoid' }}>
            {qr[l.id] ? <img src={qr[l.id]} width={120} height={120} alt={`QR ${l.id}`} /> : <div style={{ width: 120, height: 120 }} />}
            <div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 64, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' }}>{l.id}</div>
              <div style={{ fontSize: 16, marginTop: 8, fontWeight: 600 }}>{l.title}</div>
              <div style={{ fontSize: 13, color: '#555' }}>{l.note}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
