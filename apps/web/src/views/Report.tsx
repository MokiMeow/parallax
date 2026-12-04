import { useEffect, useState } from 'react';
import { ArrowRight, Check, Printer } from '@phosphor-icons/react';
import { Brand, Plate, ROLE_LABEL, VIA_LABEL, describe } from '../components/ui';
import { getReport, type BlockedItem, type MistakesReport } from '../lib/api';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const argsText = (a: Record<string, unknown>) => { const s = JSON.stringify(a); return s === '{}' ? '' : s; };
const keepIds = (t: string) => t.split(/([A-Z]{1,2}-\d+)/).map((x, i) => (i % 2 ? <span key={i} className="nowrap">{x}</span> : x));
const sorted = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

/** Every command the rules refused, across all orders, with the reason and what became of it. Read-only. */
export function Report() {
  const [r, setR] = useState<MistakesReport | undefined>();
  const [err, setErr] = useState('');
  useEffect(() => { getReport().then(setR).catch(e => setErr((e as Error).message)); }, []);

  return (
    <>
      <div className="topbar no-print"><Brand sub={<b>Report</b>} /><div className="grow" /><a className="btn ghost sm" href="/board">Control room <ArrowRight size={14} /></a></div>
      <div className="page report" style={{ maxWidth: 980 }}>
        <div className="row" style={{ alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginTop: 20 }}>
          <div className="col grow" style={{ gap: 6, minWidth: 260 }}>
            <div className="eyebrow">Parallax · Unit 3 cooling water bay</div>
            <h1 style={{ fontSize: 32, lineHeight: 1.1, letterSpacing: '-0.035em' }}>Mistakes stopped</h1>
            <p className="muted" style={{ margin: 0, maxWidth: 620 }}>Every command the rules refused, taken from each order's audit record. Nothing here was written to an order.</p>
          </div>
          <button className="btn no-print" onClick={() => window.print()}><Printer size={15} />Print or save as PDF</button>
        </div>

        {err ? <div className="panel panel-b" style={{ marginTop: 18, color: 'var(--hold-ink)' }}>{err}</div> : !r ? <div className="muted" style={{ marginTop: 24 }}>Loading the record…</div> : (
          <>
            <section className="panel rep-sum" style={{ marginTop: 20 }}>
              <div className="rep-cell"><div className="label">Blocked</div><div className="rep-n">{r.total}</div><div className="faint" style={{ fontSize: 12 }}>{r.resolved} later resolved</div></div>
              <div className="rep-cell"><div className="label">By rule</div><div className="rep-chips">{sorted(r.byCode).map(([c, n]) => <span key={c} className="chip mono">{c} · {n}</span>)}{r.total === 0 ? <span className="faint">None</span> : null}</div></div>
              <div className="rep-cell"><div className="label">By role</div><div className="rep-chips">{sorted(r.byRole).map(([c, n]) => <span key={c} className="chip">{ROLE_LABEL[c] ?? c} · {n}</span>)}{r.total === 0 ? <span className="faint">None</span> : null}</div></div>
            </section>

            {r.total === 0 ? <div className="panel panel-b muted" style={{ marginTop: 14 }}>No command has been blocked yet. When Gemini or a person asks for something the rules refuse, it appears here.</div> : (
              <div className="col" style={{ gap: 12, marginTop: 14 }}>{r.items.map(i => <Card key={`${i.orderId}-${i.seq}`} i={i} />)}</div>
            )}
            <div className="faint" style={{ fontSize: 12, margin: '18px 0 8px' }}>Generated {when(new Date().toISOString())} IST from the audit record. Times are IST.</div>
          </>
        )}
      </div>
    </>
  );
}

function Card({ i }: { i: BlockedItem }) {
  const raisedHold = i.holdsAdded.length > 0;
  const args = argsText(i.args);
  const res = i.resolution;
  return (
    <article className="panel rep-card">
      <div className="rep-top">
        <span className={`chip mono ${raisedHold ? 'hold' : ''}`}>{i.code}</span>
        <Plate id={i.orderId} size="sm" />
        <span className="muted rep-t">{i.orderTitle}</span>
        <div className="grow" />
        <span className="mono faint" style={{ fontSize: 12 }}>{when(i.at)} · rev {i.revision}</span>
      </div>
      <dl className="rep-dl">
        <div><dt>Asked</dt><dd><div>{i.actor.displayName} <span className="muted">· {ROLE_LABEL[i.actor.role] ?? i.actor.role} · {VIA_LABEL[i.actor.via] ?? i.actor.via}</span></div><div className="rp-code mono"><span>{i.command}</span>{args ? <span className="a">{args}</span> : null}</div></dd></div>
        <div><dt>If it had been written</dt><dd><span>{keepIds(i.wouldHave)}</span></dd></div>
        <div><dt>Stopped by</dt><dd><span className="mono ink" style={{ fontSize: 12.5 }}>{i.rule.code}</span><div>{keepIds(i.rule.meaning)}</div><div className="faint" style={{ fontSize: 12.5 }}>Recorded: {keepIds(i.message)}{raisedHold ? ` Hold raised: ${i.holdsAdded.join(', ')}.` : ''}</div></dd></div>
        <div><dt>Resolution</dt><dd>{res ? (
          <span className="row" style={{ gap: 7, alignItems: 'flex-start' }}><Check size={15} weight="bold" color="var(--ok)" style={{ flex: 'none', marginTop: 3 }} /><span>{res.kind === 'hold_cleared' ? `Hold ${res.code} cleared` : 'Same action accepted'} at {when(res.event.at)}: {keepIds(describe(res.event))} <span className="muted">by {res.event.actor.displayName}</span></span></span>
        ) : <span className="muted">Not resolved in the record.</span>}</dd></div>
      </dl>
    </article>
  );
}
