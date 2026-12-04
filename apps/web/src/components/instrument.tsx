import { useEffect, useRef, useState, type ReactNode } from 'react';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Led({ kind = 'on' }: { kind?: 'on' | 'ok' | 'hold' | 'off' }) {
  return <i className={`led ${kind === 'off' ? '' : kind}`} aria-hidden />;
}

/** Numbers ease up from their previous value, so a changing metric visibly moves. */
export function useCountUp(target: number, ms = 800): number {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) { setV(target); from.current = target; return undefined; }
    const start = performance.now(); const a = from.current; let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms); const e = 1 - Math.pow(1 - k, 3);
      const x = a + (target - a) * e; setV(x);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Dot-matrix numeral with optional unit. `value` undefined renders a dim placeholder. */
export function DotNum({ value, digits = 0, unit, tone, size = 52 }: { value?: number; digits?: number; unit?: string; tone?: 'hold' | 'ok'; size?: number }) {
  const v = useCountUp(value ?? 0);
  if (value === undefined) return <span className="dotnum dim" style={{ fontSize: Math.min(size, 28), color: "var(--faint)" }}>Not yet</span>;
  if (digits === 1 && unit === 's' && value < 0.1) return <span className={`dotnum ${tone ?? ''}`} style={{ fontSize: Math.min(size, 28) }}>under 0.1<span className="u">s</span></span>;
  return <span className={`dotnum ${tone ?? ''}`} style={{ fontSize: size }}>{v.toFixed(digits)}{unit ? <span className="u">{unit}</span> : null}</span>;
}

export function Seg({ n, filled, tone = 'on' }: { n: number; filled: number; tone?: 'on' | 'ok' | 'hold' }) {
  return <div className="seg" aria-hidden>{Array.from({ length: n }, (_, i) => <i key={i} className={i < filled ? tone : ''} style={{ animationDelay: `${i * 45}ms` }} />)}</div>;
}

/** Dot-matrix level meter. Columns rise with the live level; each column has its own phase so it never looks like one uniform wave. */
export function Meter({ level, cols = 22, rows = 7, active }: { level: number; cols?: number; rows?: number; active: boolean }) {
  const [t, setT] = useState(0);
  useEffect(() => { if (!active) return undefined; let raf = 0; const loop = () => { setT(performance.now()); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, [active]);
  return (
    <div className="meter" aria-hidden>
      {Array.from({ length: cols }, (_, c) => {
        const phase = Math.sin(t / (170 + (c % 5) * 37) + c * 1.7) * 0.5 + 0.5;
        const centre = 1 - Math.abs(c - (cols - 1) / 2) / (cols / 2);
        const h = active ? Math.round(rows * Math.min(1, level * (0.35 + 0.65 * centre) * (0.55 + 0.45 * phase) + (level > 0.02 ? 0 : 0.0))) : 0;
        const idle = active && level < 0.03 ? (c === Math.floor((t / 90) % cols) ? 1 : 0) : 0;
        return <div className="c" key={c}>{Array.from({ length: rows }, (_, r) => <i key={r} className={rows - r <= Math.max(h, idle) ? 'on' : ''} />)}</div>;
      })}
    </div>
  );
}

/** Types text in once. New text appended to the same string continues from where it was. */
export function Typewriter({ text, cps = 70, className }: { text: string; cps?: number; className?: string }) {
  const [n, setN] = useState(reduced() ? text.length : 0);
  useEffect(() => {
    if (n >= text.length) return undefined;
    const t = setTimeout(() => setN(x => Math.min(text.length, x + Math.max(1, Math.round((text.length - x) / 40)))), 1000 / cps);
    return () => clearTimeout(t);
  }, [n, text, cps]);
  return <span className={`${className ?? ''} ${n < text.length ? 'caret' : ''}`}>{text.slice(0, n)}</span>;
}

export function Ticker({ items, seconds = 40 }: { items: ReactNode[]; seconds?: number }) {
  if (!items.length) return null;
  return <div className="ticker"><div className="track" style={{ animationDuration: `${seconds}s` }}>{items.map((x, i) => <span key={i}>{x}</span>)}</div></div>;
}

export function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <span className="clock"><Led kind="on" />{now.toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })} IST</span>;
}
