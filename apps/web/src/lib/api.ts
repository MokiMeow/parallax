import type { Inventory, Result, Role, WorkOrder } from '@parallax/core';
export type { AuditEvent, Hold, Inventory, Result, Role, WorkOrder } from '@parallax/core';

export type OrderWithStatus = WorkOrder & { status: string };

export interface SessionInfo { token: string; role: Role; displayName: string }
/** `?seat=<name>` gives an embedded page its own session slot (used by /demo iframes). */
export const sessionKey = (seat: string | null = new URLSearchParams(location.search).get('seat')): string => (seat ? `parallax.session.${seat}` : 'parallax.session');
const KEY = sessionKey();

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
export type { MistakesReport, BlockedItem } from '@parallax/core';
export interface ReplayState {
  revision: number; status: string; expectedAsset: string; approvedSku: string; holds: WorkOrder['holds']; observations: WorkOrder['observations'];
  confirmations: WorkOrder['confirmations']; reservation: WorkOrder['reservation'] | null; evidence: WorkOrder['evidence']; review: WorkOrder['review'] | null; closure: WorkOrder['closure'] | null;
}
export interface ReplayFrame {
  seq: number; at: string; actor: WorkOrder['audit'][number]['actor']; command: string; args: Record<string, unknown>; ok: boolean; code: string; message: string;
  revisionBefore: number; revisionAfter: number; holdChanges: WorkOrder['audit'][number]['holdChanges'] | null; consistent: boolean; state: ReplayState;
}
export interface Replay { orderId: string; title: string; matches: boolean; initial: ReplayState; frames: ReplayFrame[] }
export const getReplay = async (id: string) => json<Replay>(await fetch(`/api/orders/${encodeURIComponent(id)}/replay`));
export const getReport = async () => json<import('@parallax/core').MistakesReport>(await fetch('/api/report'));
export const getInventory =async () => json<Inventory>(await fetch('/api/inventory'));
export const getMetrics = async () => json<Record<string, unknown>>(await fetch('/api/metrics'));

export async function sendCommand(orderId: string, command: string, args: Record<string, unknown>, expectedRevision: number, auth: { token?: string; adminKey?: string }): Promise<{ result: Result; order: WorkOrder }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth.adminKey) headers['x-admin-key'] = auth.adminKey; else if (auth.token) headers['x-session-token'] = auth.token;
  return json(await fetch(`/api/orders/${encodeURIComponent(orderId)}/commands`, { method: 'POST', headers, body: JSON.stringify({ command, args, expectedRevision, idempotencyKey: crypto.randomUUID() }) }));
}

export async function resetDemo(adminKey: string): Promise<void> {
  await json(await fetch('/api/admin/reset', { method: 'POST', headers: { 'x-admin-key': adminKey } }));
}

/** Subscribe to committed changes. Reconnects automatically (EventSource default). */
export interface Utterance { id: string; orderId: string; role: string; actor: string; speaker: 'person' | 'gemini'; text: string; lang?: string; at: string; toolCallId?: string }
export async function getTranscript(orderId: string, auth: { token?: string; adminKey?: string }): Promise<Utterance[]> {
  const headers: Record<string, string> = {};
  if (auth.adminKey) headers['x-admin-key'] = auth.adminKey; else if (auth.token) headers['x-session-token'] = auth.token;
  return json<Utterance[]>(await fetch(`/api/orders/${encodeURIComponent(orderId)}/transcript`, { headers }));
}
/** One shared /api/stream per page. Browsers allow 6 connections per host, so a stream per component would
 *  starve ordinary requests once a few views (or demo iframes) are open. Closed when the last listener leaves. */
let shared: EventSource | undefined; let users = 0;
function listen(type: string, fn: (data: string) => void): () => void {
  shared ??= new EventSource('/api/stream'); users++;
  const es = shared;
  const h = (e: Event) => fn((e as MessageEvent<string>).data);
  es.addEventListener(type, h);
  return () => { es.removeEventListener(type, h); if (--users === 0) { es.close(); shared = undefined; } };
}
/** The stream only says that an order's conversation changed (no text); the words are fetched with auth. */
export function onTranscriptPing(cb: (orderId: string) => void): () => void {
  return listen('transcript', d => { try { cb((JSON.parse(d) as { orderId: string }).orderId); } catch { /* ignore */ } });
}
export function subscribe(onOrder: (o: WorkOrder) => void, onInventory?: (i: Inventory) => void): () => void {
  const off = [listen('order', d => onOrder(JSON.parse(d) as WorkOrder))];
  if (onInventory) off.push(listen('inventory', d => onInventory(JSON.parse(d) as Inventory)));
  return () => off.forEach(f => f());
}

export function evidenceUrl(uri: string): string {
  // Memory store uses /api/evidence/:id; Cloud Storage uses gs:// which the server signs on read.
  if (uri.startsWith('/') || uri.startsWith('http')) return uri;
  const id = uri.split('/').pop()?.replace(/\.jpg$/, '') ?? '';
  return `/api/evidence/${id}`;
}

export type Lang = 'en' | 'hi' | 'kn' | 'ta' | 'te';
export const LANGS: { id: Lang; label: string }[] = [{ id: 'en', label: 'English' }, { id: 'hi', label: 'हिन्दी' }, { id: 'kn', label: 'ಕನ್ನಡ' }, { id: 'ta', label: 'தமிழ்' }, { id: 'te', label: 'తెలుగు' }];
export interface HandoverNote { text: string; lang: Lang; model: string; generatedAt: string }

/** POST /api/handover/summary. Errors carry a plain sentence for the UI. */
export async function fetchHandoverNote(lang: Lang): Promise<HandoverNote> {
  const r = await fetch('/api/handover/summary', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang }) });
  if (!r.ok) throw new Error(r.status === 404 ? 'Handover writer is not available on this server.' : r.status === 429 ? 'Too many requests. Try again in a minute.' : `Request failed (${r.status})`);
  return (await r.json()) as HandoverNote;
}
/** POST /api/handover/speech. Resolves to an object URL for the WAV. A 503 means Gemini is not configured. */
export async function fetchHandoverSpeech(lang: Lang, text: string): Promise<string> {
  const r = await fetch('/api/handover/speech', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang, text }) });
  if (!r.ok) {
    const j = await r.json().catch(() => ({})) as { error?: string };
    throw new Error(r.status === 503 ? 'Spoken handover is not configured on this server. Read the note instead.' : r.status === 429 ? 'Spoken handover is busy. Try again in a minute.' : j.error ?? `Could not read it aloud (${r.status}).`);
  }
  return URL.createObjectURL(await r.blob());
}

/** Whether this server runs the scripted demo checker. Asked once per page load. */
let partnerEnabled: Promise<boolean> | undefined;
export function demoPartnerEnabled(): Promise<boolean> {
  partnerEnabled ??= fetch('/api/health').then(r => (r.ok ? r.json() : null)).then((j: { demo?: { partner?: boolean } } | null) => j?.demo?.partner === true).catch(() => false);
  return partnerEnabled;
}
export class PartnerError extends Error { constructor(message: string, readonly status: number) { super(message); } }
/** POST /api/demo/partner. Anjali's action goes through the same rules as a real checker. */
export async function partnerAct(body: { action: 'read'; asset: 'B-12' | 'B-21' } | { action: 'confirm' }): Promise<{ result: Result; order: WorkOrder }> {
  const res = await fetch('/api/demo/partner', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new PartnerError(res.status === 429 ? 'Slow down a little.' : res.status === 404 ? 'The demo partner is not switched on here.' : j.error ?? `Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as { result: Result; order: WorkOrder };
}
