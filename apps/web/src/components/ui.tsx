import { useState, type ReactNode } from 'react';
import {
  ArrowUUpLeft, Broadcast, Check, ClipboardText, Ear, Eye, HandPalm, Package, PaperPlaneTilt, Scan, SealCheck, ShieldCheck, User, Warning, Waveform,
} from '@phosphor-icons/react';
import type { AuditEvent, Hold, WorkOrder } from '../lib/api';
import { Led } from './instrument';

export function Brand({ sub }: { sub?: ReactNode }) {
  return (
    <a className="brand" href="/">
      <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="8" fill="#0e1116" /><circle cx="12.5" cy="16" r="7.5" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="2" /><circle cx="19.5" cy="16" r="7.5" fill="none" stroke="#fff" strokeWidth="2" /><path d="M16 9.37 A7.5 7.5 0 0 1 16 22.63 A7.5 7.5 0 0 1 16 9.37 Z" fill="#2b6bff" /></svg>
      <span>Parallax</span>
      {sub ? <span className="crumb">/ {sub}</span> : null}
    </a>
  );
}

export const STATUS_LABEL: Record<string, string> = {
  closed: 'Closed', on_hold: 'On hold', awaiting_review: 'Awaiting review', in_progress: 'In progress',
  awaiting_stores: 'Awaiting stores', verified: 'Verified', verifying: 'Verifying',
};
export function StatusPill({ status }: { status: string }) {
  const cls = status === 'on_hold' ? 'hold' : status === 'closed' || status === 'verified' ? 'ok' : status === 'awaiting_review' || status === 'awaiting_stores' || status === 'in_progress' ? 'live' : '';
  return <span className={`pill ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function Plate({ id, size = 'md', state }: { id?: string; size?: 'sm' | 'md' | 'lg'; state?: 'bad' | 'good' }) {
  return <span className={`plate ${size} ${id ? state ?? '' : 'empty'}`} {...(id ? {} : { role: 'img', 'aria-label': 'No read yet', title: 'No read yet' })}>{id ?? '- -'}</span>;
}

/** Display name for a user id, taken from the order's own audit trail. */
export function who(o: WorkOrder, userId: string): string {
  return o.audit.find(e => e.actor.userId === userId)?.actor.displayName ?? (userId.length > 16 ? 'unknown user' : userId);
}

export function statusOf(o: WorkOrder): string {
  if (o.closure) return 'closed';
  if (o.holds.length) return 'on_hold';
  if (o.review?.state === 'pending') return 'awaiting_review';
  if (o.reservation?.state === 'reserved') return 'in_progress';
  if (o.reservation?.state === 'proposed') return 'awaiting_stores';
  if (o.confirmations.field === o.revision && o.confirmations.checker === o.revision) return 'verified';
  return 'verifying';
}

export function Steps({ o }: { o: WorkOrder }) {
  const verified = o.confirmations.field === o.revision && o.confirmations.checker === o.revision;
  const reserved = o.reservation?.state === 'reserved' || o.reservation?.state === 'consumed';
  const evidence = Boolean(o.evidence.completionPhoto && o.evidence.partTag?.matches);
  const reviewed = o.review?.state === 'pending' || Boolean(o.closure);
  const closed = Boolean(o.closure);
  const done = [verified, reserved, evidence, reviewed, closed];
  const now = done.findIndex(d => !d);
  const holdAt = (code: string) => o.holds.some(h => h.code === code);
  const blocked = [holdAt('ASSET_MISMATCH') || holdAt('TAG_UNCLEAR'), holdAt('NO_STOCK') || holdAt('ASSET_CHANGED_AFTER_RESERVATION'), holdAt('PART_TAG_MISMATCH') || holdAt('EVIDENCE_MISSING') || holdAt('WORKER_HOLD'), holdAt('RETURNED_BY_SUPERVISOR'), false];
  const names = ['Verify asset', 'Reserve spare', 'Execute + evidence', 'Supervisor review', 'Close'];
  return (
    <div className="steps">
      {names.map((n, i) => (
        <div key={n} className={`step ${done[i] ? 'done' : blocked[i] ? 'blocked' : i === now ? 'now' : ''}`}>
          <div className="bar" />
          <div className="n">{String(i + 1).padStart(2, '0')}</div>
          <div className="s">{n}</div>
        </div>
      ))}
    </div>
  );
}

export function Holds({ holds }: { holds: Hold[] }) {
  if (!holds.length) return null;
  return (
    <div className="col" style={{ gap: 8 }}>
      {holds.map((h, i) => (
        <div className="hold-card" key={`${h.code}-${i}`}>
          <div className="code"><Led kind="hold" />{h.code.replaceAll('_', ' ')}</div>
          <div className="msg">{h.message}</div>
          <div className="next">Next: {h.nextStep}</div>
        </div>
      ))}
    </div>
  );
}

/** Two lines of sight converging on the order's asset. Red and split when the views disagree. */
export function Convergence({ o, compact }: { o: WorkOrder; compact?: boolean }) {
  const f = o.observations.field?.asset; const c = o.observations.checker?.asset; const e = o.expectedAsset;
  const fOk = f === e; const cOk = c === e;
  const fConf = o.confirmations.field === o.revision; const cConf = o.confirmations.checker === o.revision;
  const W = 300; const H = compact ? 150 : 190; const midY = H / 2; const top = H * 0.2; const bot = H * 0.8;
  const target = (ok: boolean | undefined, y0: number) => (ok ? midY : y0 + (midY - y0) * 0.25);
  const col = (obs: string | undefined, ok: boolean, conf: boolean) => (!obs ? '#d9dce1' : ok ? (conf ? '#17a05d' : '#6b7280') : '#e5484d');
  const end = W - 6;
  const lane = (y0: number, y1: number) => `M 0 ${y0} C ${W * 0.45} ${y0}, ${W * 0.55} ${y1}, ${end} ${y1}`;
  const both = fOk && cOk;
  return (
    <div className="conv-grid" style={{ height: H }} role="img" aria-label={`Field sees ${f ?? 'nothing'}, checker sees ${c ?? 'nothing'}, order expects ${e}`}>
      <div className="conv-readers">
        <div style={{ top: `calc(${(top / H) * 100}% - 15px)` }}><Lens who="Field" id={f} ok={fOk} conf={fConf} /></div>
        <div style={{ top: `calc(${(bot / H) * 100}% - 15px)` }}><Lens who="Checker" id={c} ok={cOk} conf={cConf} demo={o.observations.checker?.by === 'demo-partner'} /></div>
      </div>
      <svg className="conv" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: H, width: '100%', minWidth: 0 }}>
        <path className="lane" vectorEffect="non-scaling-stroke" d={lane(top, target(f ? fOk : undefined, top))} stroke={col(f, fOk, fConf)} strokeDasharray={f ? undefined : '4 5'} />
        <path className="lane" vectorEffect="non-scaling-stroke" d={lane(bot, target(c ? cOk : undefined, bot))} stroke={col(c, cOk, cConf)} strokeDasharray={c ? undefined : '4 5'} />
        {f ? <path className="flow" vectorEffect="non-scaling-stroke" d={lane(top, target(fOk, top))} stroke="#fff" opacity={0.9} /> : null}
        {c ? <path className="flow" vectorEffect="non-scaling-stroke" d={lane(bot, target(cOk, bot))} stroke="#fff" opacity={0.9} /> : null}
      </svg>
      <div className="conv-target">
        <span className={`conv-dot ${both ? (fConf && cConf ? 'ok' : 'on') : ''}`} />
        <span className="col" style={{ gap: 6 }}>
          <span className="label">Order expects</span>
          <Plate id={e} size="md" state={both && fConf && cConf ? 'good' : undefined} />
        </span>
      </div>
    </div>
  );
}
function Lens({ who, id, ok, conf, demo }: { who: string; id?: string; ok: boolean; conf: boolean; demo?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className="label" style={{ width: 62 }}>{who}</span>
      <Plate id={id} size="sm" state={id ? (ok ? (conf ? 'good' : undefined) : 'bad') : undefined} />
      {conf ? <SealCheck size={16} weight="fill" color="#17a05d" aria-label="confirmed" /> : null}
      {demo ? <span className="chip" style={{ height: 18, fontSize: 10.5, padding: '0 6px' }}>demo partner</span> : null}
    </span>
  );
}

export const CMD_ICON: Record<string, ReactNode> = {
  observe: <Eye size={11} weight="bold" />, confirm: <Check size={11} weight="bold" />, hold: <HandPalm size={11} weight="bold" />, resume: <Waveform size={11} weight="bold" />,
  propose_spare: <Package size={11} weight="bold" />, stores_readback: <Broadcast size={11} weight="bold" />, stores_confirm: <Check size={11} weight="bold" />,
  record_progress: <ClipboardText size={11} weight="bold" />, attach_evidence: <Scan size={11} weight="bold" />, submit_for_review: <PaperPlaneTilt size={11} weight="bold" />,
  return_job: <ArrowUUpLeft size={11} weight="bold" />, approve_closure: <ShieldCheck size={11} weight="bold" />, change_expected_asset: <Warning size={11} weight="bold" />, voice_check: <Ear size={11} weight="bold" />,
};
export const VIA_LABEL: Record<string, string> = { live: 'Gemini Live', web: 'Web', enterprise: 'Gemini Enterprise', system: 'System', demo: 'Demo partner' };
export const ROLE_LABEL: Record<string, string> = { field: 'Field tech', checker: 'Checker', stores: 'Stores', supervisor: 'Supervisor' };

export function describe(e: AuditEvent): string {
  const a = e.args as Record<string, string | undefined>;
  switch (e.command) {
    case 'observe': return `Reported ${a.asset}${a.source === 'scan' ? ' (scan)' : a.source?.includes('camera') ? ' (speech + camera)' : ''}`;
    case 'confirm': return `Confirmed ${a.asset}`;
    case 'propose_spare': return `Requested spare ${a.sku}`;
    case 'stores_readback': return `Read back ${a.sku}`;
    case 'stores_confirm': return 'Reserved one kit';
    case 'attach_evidence': return a.kind === 'part_tag' ? `Part tag read ${a.read}` : 'Completion photo';
    case 'record_progress': return `${a.kind === 'exception' ? 'Exception' : 'Progress'}: ${a.text}`;
    case 'hold': return a.reason?.startsWith('Stopped by voice') ? 'Stopped by voice' : `Hold: ${a.reason}`;
    case 'return_job': return `Returned: ${a.reason}`;
    case 'approve_closure': return 'Approved closure';
    case 'submit_for_review': return 'Submitted for review';
    case 'resume': return 'Resumed the job';
    case 'change_expected_asset': return `Changed order asset to ${a.asset}`;
    case 'voice_check': { const v = e.args as { proposed?: string; heard?: string[] }; return `Second ear: heard ${(v.heard ?? []).join(' > ') || 'nothing'}, Gemini proposed ${v.proposed}`; }
    default: return e.command.replaceAll('_', ' ');
  }
}

export const GOOD = new Set(['confirm', 'stores_confirm', 'approve_closure']);
export const TOOL: Record<string, string> = {
  observe: 'report_observation', confirm: 'confirm_asset', propose_spare: 'request_spare', stores_readback: 'read_back_sku', stores_confirm: 'confirm_reservation',
  attach_evidence: 'capture_evidence', record_progress: 'record_progress', submit_for_review: 'submit_for_review', hold: 'hold_job', resume: 'resume_job',
  return_job: 'return_job', approve_closure: 'approve_closure', voice_check: 'second_ear', change_expected_asset: 'change_asset',
};
const at = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' });

/** Every action as a step log: what was asked, what Parallax decided, who, through which channel, how fast. Newest first. */
export function AuditFeed({ events, limit = 6 }: { events: AuditEvent[]; limit?: number }) {
  const [all, setAll] = useState(false);
  const list = [...events].reverse().slice(0, all ? 200 : limit);
  if (!list.length) return <div className="muted" style={{ padding: '8px 0', fontSize: 13.5 }}>No activity yet. Actions from the floor appear here the moment they are checked.</div>;
  return (
    <div className="log">
      {list.map((e, i) => {
        const ai = e.actor.via === 'live' || e.actor.via === 'enterprise';
        const cls = !e.ok ? 'bad' : GOOD.has(e.command) ? 'ok' : ai ? 'ai' : '';
        return (
          <div key={e.seq} className={`log-i ${cls}`} style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
            <div className="log-dot">{CMD_ICON[e.command] ?? <User size={11} />}</div>
            <div className="log-t">{describe(e)}</div>
            <div className="log-when">{at(e.at)}</div>
            <div className="log-sub">{e.ok ? e.message : <><b style={{ fontWeight: 600 }}>Blocked</b> · {e.message}</>}</div>
            <div className="log-meta">
              {ai ? <span className="chip accent mono">{TOOL[e.command] ?? e.command}</span> : null}
              <span className="chip">{e.actor.displayName} · {ROLE_LABEL[e.actor.role] ?? e.actor.role}</span>
              <span className="chip">{VIA_LABEL[e.actor.via] ?? e.actor.via}</span>
              {e.revisionAfter !== e.revisionBefore ? <span className="chip mono">rev {e.revisionBefore} → {e.revisionAfter}</span> : null}
              {e.timing?.latencyMs !== undefined ? <span className="chip mono">{(e.timing.latencyMs / 1000).toFixed(2)} s</span> : null}
              {!e.ok ? <span className="chip hold mono">{e.code}</span> : null}
            </div>
          </div>
        );
      })}
      {events.length > limit ? <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => setAll(a => !a)}>{all ? 'Show latest only' : `Show all ${events.length}`}</button> : null}
    </div>
  );
}
