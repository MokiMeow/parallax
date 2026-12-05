import { saveSession, startSession, type Role } from './api';

/** The demo crew code is public by design: it only opens the synthetic demo job. Override at build time with VITE_DEMO_CREW_CODE. */
export const DEMO_CREW_CODE: string = (import.meta.env.VITE_DEMO_CREW_CODE as string | undefined) || 'parallax-demo';

export type DemoRole = Extract<Role, 'field' | 'checker' | 'stores'>;
export const DEMO_NAMES: Record<DemoRole, string> = { field: 'Ravi', checker: 'Anjali', stores: 'Imran' };
export const DEMO_TITLES: Record<DemoRole, string> = { field: 'Field technician', checker: 'Checker', stores: 'Stores' };
export const DEMO_PATHS: Record<DemoRole, string> = { field: '/field', checker: '/checker', stores: '/stores' };
export const isDemoRole = (v: unknown): v is DemoRole => v === 'field' || v === 'checker' || v === 'stores';

/** Join the demo crew with the default name for the role. Stores the session exactly like the normal join form, then opens the role page. */
export async function joinDemo(role: DemoRole, opts: { replace?: boolean } = {}): Promise<void> {
  const session = await startSession(role, DEMO_NAMES[role], DEMO_CREW_CODE);
  saveSession(session);
  if (opts.replace) location.replace(DEMO_PATHS[role]); else location.href = DEMO_PATHS[role];
}

/** Plain sentence for a failed join. */
export function joinErrorText(e: unknown): string {
  const m = (e as Error)?.message ?? '';
  if (m === 'Authentication required.') return 'This server does not accept the demo crew code.';
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'Could not reach the server. Check your connection.';
  return m || 'Could not join the demo.';
}

/** POST /api/demo/reset. Resolves to a plain-language result for the UI. */
export async function resetDemoPublic(): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch('/api/demo/reset', { method: 'POST' });
    if (r.ok) return { ok: true, message: 'Demo job reset. Everyone starts from the first step.' };
    if (r.status === 404) return { ok: false, message: 'Reset is not switched on for this server.' };
    const b = (await r.json().catch(() => ({}))) as { error?: string };
    return { ok: false, message: b.error ?? `Reset failed (${r.status}).` };
  } catch { return { ok: false, message: 'Could not reach the server.' }; }
}
