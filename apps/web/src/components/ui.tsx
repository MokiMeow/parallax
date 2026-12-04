import type { ReactNode } from 'react';
import {
  Broadcast, CheckCircle, ClipboardText, Ear, Eye, HandPalm, Package, Prohibit, Scan, SealCheck, ShieldCheck, User, Warning, Waveform,
} from '@phosphor-icons/react';
import type { AuditEvent, Hold, WorkOrder } from '../lib/api';
import { Led } from './instrument';

export function Brand({ sub }: { sub?: ReactNode }) {
  return (
    <a className="brand" href="/">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden><path d="M5 8 L16 24 L27 8" fill="none" stroke="#9a9a9a" strokeWidth="2.4" strokeLinecap="round" /><circle cx="16" cy="24" r="3.6" fill="#fff" /></svg>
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
  return <span className={`plate ${size} ${id ? state ?? '' : 'empty'}`}>{id ?? '- -'}</span>;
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
  const W = 440; const H = compact ? 150 : 190; const midY = H / 2;
  const target = (ok: boolean | undefined, side: -1 | 1) => (ok ? midY : midY + side * (H * 0.36));
  const col = (obs: string | undefined, ok: boolean, conf: boolean) => (!obs ? '#333' : ok ? (conf ? '#3ddc84' : '#d0d0d0') : '#ff3b30');
  const lane = (y0: number, y1: number) => `M 0 ${y0} C 130 ${y0}, 200 ${y1}, 330 ${y1}`;
  return (
    <div style={{ position: 'relative' }}>
      <svg className="conv" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: H, marginLeft: 150, width: 'calc(100% - 150px)' }} role="img" aria-label={`Field sees ${f ?? 'nothing'}, checker sees ${c ?? 'nothing'}, order expects ${e}`}>
        <path className="lane" vectorEffect="non-scaling-stroke" d={lane(midY - H * 0.32, target(f ? fOk : undefined, -1))} stroke={col(f, fOk, fConf)} strokeDasharray={f ? undefined : '4 5'} />
        <path className="lane" vectorEffect="non-scaling-stroke" d={lane(midY + H * 0.32, target(c ? cOk : undefined, 1))} stroke={col(c, cOk, cConf)} strokeDasharray={c ? undefined : '4 5'} />
        {f ? <path className="flow" vectorEffect="non-scaling-stroke" d={lane(midY - H * 0.32, target(fOk, -1))} stroke="#000" opacity={0.55} /> : null}
        {c ? <path className="flow" vectorEffect="non-scaling-stroke" d={lane(midY + H * 0.32, target(cOk, 1))} stroke="#000" opacity={0.55} /> : null}
        <ellipse cx={330} cy={midY} rx={(fOk && cOk ? 7 : 5) * 0.55} ry={fOk && cOk ? 7 : 5} fill={fOk && cOk ? (fConf && cConf ? '#3ddc84' : '#fff') : '#444'} />
      </svg>
      <div style={{ position: 'absolute', left: 0, top: `calc(${((midY - H * 0.32) / H) * 100}% - 15px)` }} className="row"><Lens who="Field" id={f} ok={fOk} conf={fConf} /></div>
      <div style={{ position: 'absolute', left: 0, top: `calc(${((midY + H * 0.32) / H) * 100}% - 15px)` }} className="row"><Lens who="Checker" id={c} ok={cOk} conf={cConf} /></div>
      <div style={{ position: 'absolute', right: 0, top: 'calc(50% - 20px)' }} className="col" >
        <span className="label" style={{ textAlign: 'right' }}>Order expects</span>
        <Plate id={e} size="md" state={fOk && cOk && fConf && cConf ? 'good' : undefined} />
      </div>
    </div>
  );
}
function Lens({ who, id, ok, conf }: { who: string; id?: string; ok: boolean; conf: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className="label" style={{ width: 66 }}>{who}</span>
      <Plate id={id} size="sm" state={id ? (ok ? (conf ? 'good' : undefined) : 'bad') : undefined} />
      {conf ? <SealCheck size={16} weight="fill" color="#3ddc84" aria-label="confirmed" /> : null}
    </span>
  );
}

const CMD_ICON: Record<string, ReactNode> = {
  observe: <Eye size={14} />, confirm: <CheckCircle size={14} />, hold: <HandPalm size={14} />, resume: <Waveform size={14} />,
  propose_spare: <Package size={14} />, stores_readback: <Broadcast size={14} />, stores_confirm: <Package size={14} weight="fill" />,
  record_progress: <ClipboardText size={14} />, attach_evidence: <Scan size={14} />, submit_for_review: <ClipboardText size={14} weight="fill" />,
  return_job: <Prohibit size={14} />, approve_closure: <ShieldCheck size={14} weight="fill" />, change_expected_asset: <Warning size={14} />, voice_check: <Ear size={14} />,
};
const VIA_LABEL: Record<string, string> = { live: 'Gemini Live', web: 'Web', enterprise: 'Gemini Enterprise', system: 'System' };
const ROLE_LABEL: Record<string, string> = { field: 'Field tech', checker: 'Checker', stores: 'Stores', supervisor: 'Supervisor' };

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
    case 'hold': return `Hold: ${a.reason}`;
    case 'return_job': return `Returned: ${a.reason}`;
    case 'approve_closure': return 'Approved closure';
    case 'change_expected_asset': return `Changed order asset to ${a.asset}`;
    case 'voice_check': { const v = e.args as { proposed?: string; heard?: string[] }; return `Second ear: heard ${(v.heard ?? []).join(' > ') || 'nothing'}, Gemini proposed ${v.proposed}`; }
    default: return e.command.replaceAll('_', ' ');
  }
}

export function AuditFeed({ events, limit = 40 }: { events: AuditEvent[]; limit?: number }) {
  const list = [...events].reverse().slice(0, limit);
  if (!list.length) return <div className="panel-b muted">No activity yet.</div>;
  return (
    <div className="feed">
      {list.map(e => (
        <div key={e.seq} className={`feed-i ${e.ok ? (['confirm', 'stores_confirm', 'approve_closure'].includes(e.command) ? 'good' : '') : 'bad'}`}>
          <div className="ic">{CMD_ICON[e.command] ?? <User size={14} />}</div>
          <div className="grow">
            <div className="t">{describe(e)}</div>
            <div className="m">{e.ok ? e.message : `Blocked: ${e.message}`}</div>
            <div className="row" style={{ marginTop: 6, flexWrap: 'wrap', gap: 5 }}>
              <span className="chip">{ROLE_LABEL[e.actor.role] ?? e.actor.role} · {e.actor.displayName}</span>
              <span className={`chip ${e.actor.via === 'live' || e.actor.via === 'enterprise' ? 'accent' : ''}`}>{VIA_LABEL[e.actor.via] ?? e.actor.via}</span>
              {e.revisionAfter !== e.revisionBefore ? <span className="chip">rev {e.revisionBefore} → {e.revisionAfter}</span> : null}
              {e.timing?.latencyMs !== undefined ? <span className="chip accent">{(e.timing.latencyMs / 1000).toFixed(2)} s</span> : null}
            </div>
          </div>
          <div className="faint mono" style={{ fontSize: 11 }}>{new Date(e.at).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })}</div>
        </div>
      ))}
    </div>
  );
}
