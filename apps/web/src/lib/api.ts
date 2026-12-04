import type { Inventory, Result, Role, WorkOrder } from '@parallax/core';
export type { AuditEvent, Hold, Inventory, Result, Role, WorkOrder } from '@parallax/core';

export type OrderWithStatus = WorkOrder & { status: string };

export interface SessionInfo { token: string; role: Role; displayName: string }
const KEY = 'parallax.session';

export function loadSession(): SessionInfo | undefined {
  try { const v = sessionStorage.getItem(KEY); return v ? (JSON.parse(v) as SessionInfo) : undefined; } catch { return undefined; }
}
export function saveSession(s: SessionInfo | undefined): void {
  if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY);
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { const b = (await res.json()) as { error?: string }; if (b.error) msg = b.error; } catch { /* keep default */ }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function startSession(role: Role, displayName: string, crewCode: string): Promise<SessionInfo> {
  const r = await json<{ token: string }>(await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role, displayName, crewCode }) }));
  return { token: r.token, role, displayName };
}

export const listOrders = async () => json<OrderWithStatus[]>(await fetch('/api/orders'));
export const getOrder = async (id: string) => json<WorkOrder>(await fetch(`/api/orders/${encodeURIComponent(id)}`));
export const getInventory = async () => json<Inventory>(await fetch('/api/inventory'));
export const getMetrics = async () => json<Record<string, unknown>>(await fetch('/api/metrics'));

export async function sendCommand(orderId: string, command: string, args: Record<string, unknown>, expectedRevision: number, auth: { token?: string; adminKey?: string }): Promise<{ result: Result; order: WorkOrder }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth.adminKey) headers['x-admin-key'] = auth.adminKey; else if (auth.token) headers.authorization = `Bearer ${auth.token}`;
  return json(await fetch(`/api/orders/${encodeURIComponent(orderId)}/commands`, { method: 'POST', headers, body: JSON.stringify({ command, args, expectedRevision, idempotencyKey: crypto.randomUUID() }) }));
}

export async function resetDemo(adminKey: string): Promise<void> {
  await json(await fetch('/api/admin/reset', { method: 'POST', headers: { 'x-admin-key': adminKey } }));
}

/** Subscribe to committed changes. Reconnects automatically (EventSource default). */
export function subscribe(onOrder: (o: WorkOrder) => void, onInventory?: (i: Inventory) => void): () => void {
  const es = new EventSource('/api/stream');
  es.addEventListener('order', e => onOrder(JSON.parse((e as MessageEvent<string>).data) as WorkOrder));
  if (onInventory) es.addEventListener('inventory', e => onInventory(JSON.parse((e as MessageEvent<string>).data) as Inventory));
  return () => es.close();
}

export function evidenceUrl(uri: string): string {
  // Memory store uses /api/evidence/:id; Cloud Storage uses gs:// which the server signs on read.
  if (uri.startsWith('/') || uri.startsWith('http')) return uri;
  const id = uri.split('/').pop()?.replace(/\.jpg$/, '') ?? '';
  return `/api/evidence/${id}`;
}
