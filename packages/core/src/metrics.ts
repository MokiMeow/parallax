import type { AuditEvent, HoldCode, WorkOrder } from './types.js';
export interface PilotMetrics {
  timeToConfirmMs: number | null;
  holdsByCode: Partial<Record<HoldCode, number>>;
  falseHolds: number; wrongSpareBlocks: number; readbackMismatches: number; returnedJobs: number;
  toolCallLatencyMs: { p50: number | null; p95: number | null };
  commandsByChannel: { live: number; web: number; enterprise: number; system: number; demo: number };
}
function aggregate(events: AuditEvent[], times: number[]): PilotMetrics {
  const m: PilotMetrics = { timeToConfirmMs: times.length ? times.reduce((a,b) => a+b,0) / times.length : null, holdsByCode: {}, falseHolds: 0, wrongSpareBlocks: 0, readbackMismatches: 0, returnedJobs: 0, toolCallLatencyMs: { p50: null, p95: null }, commandsByChannel: { live: 0, web: 0, enterprise: 0, system: 0, demo: 0 } };
  const latency: number[] = [];
  for (const e of events) {
    m.commandsByChannel[e.actor.via]++;
    for (const h of e.holdChanges?.added ?? []) m.holdsByCode[h] = (m.holdsByCode[h] ?? 0) + 1;
    m.falseHolds += e.holdChanges?.falseCleared ?? 0;
    if (e.code === 'WRONG_SPARE') m.wrongSpareBlocks++;
    if (e.code === 'READBACK_MISMATCH') m.readbackMismatches++;
    if (e.ok && e.command === 'return_job') m.returnedJobs++;
    if (e.timing?.latencyMs !== undefined && Number.isFinite(e.timing.latencyMs) && e.timing.latencyMs >= 0) latency.push(e.timing.latencyMs);
  }
  latency.sort((a,b) => a-b);
  const percentile = (p: number) => latency.length ? latency[Math.ceil(latency.length*p)-1] ?? null : null;
  m.toolCallLatencyMs = { p50: percentile(.5), p95: percentile(.95) };
  return m;
}
function confirmationTime(order: WorkOrder): number | null {
  const start = order.audit.findIndex(e => e.command === 'observe' && e.ok);
  const first = order.audit[start];
  if (!first) return null;
  let revision = first.revisionBefore;
  const confirmed = new Set<string>();
  for (const e of order.audit.slice(start)) {
    if (e.revisionAfter !== revision) { confirmed.clear(); revision = e.revisionAfter; }
    if (e.ok && e.command === 'confirm') confirmed.add(e.actor.role);
    if (confirmed.has('field') && confirmed.has('checker')) return Math.max(0, Date.parse(e.at) - Date.parse(first.at));
  }
  return null;
}
export function metrics(orders: WorkOrder[]): { perOrder: Record<string, PilotMetrics>; overall: PilotMetrics } {
  const perOrder: Record<string, PilotMetrics> = {};
  const times: number[] = [];
  for (const order of orders) {
    const time = confirmationTime(order);
    if (time !== null) times.push(time);
    perOrder[order.id] = aggregate(order.audit, time === null ? [] : [time]);
  }
  return { perOrder, overall: aggregate(orders.flatMap(o => o.audit), times) };
}
