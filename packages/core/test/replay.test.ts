import { describe, expect, it } from 'vitest';
import { apply, createSeed, replay, replayMatches, type Command, type Context, type Role, type State } from '../src/index.js';

function run(id = 'WO-1042') {
  const seed = createSeed();
  let state: State = { order: structuredClone(seed.orders.find(o => o.id === id)!), inventory: structuredClone(seed.inventory) };
  let n = 0;
  const step = (command: Command['command'], args: Record<string, unknown>, role: Role = 'field', expectedRevision = state.order.revision) => {
    const ctx: Context = { actor: { role, userId: `${role}-1`, displayName: role, via: 'live' }, now: new Date(Date.UTC(2026, 11, 4, 1, 0, n++)).toISOString(), idempotencyKey: `k${n}`, expectedRevision, timing: { latencyMs: 100 + n } };
    const a = apply(state, { command, args } as Command, ctx);
    state = { order: a.order, inventory: a.inventory };
    return a.result;
  };
  return { seed: createSeed(), get state() { return state; }, step };
}

describe('black box replay', () => {
  it('re-derives the stored order from the log alone (demo story)', () => {
    const r = run();
    r.step('observe', { asset: 'B-12', source: 'speech+camera' });
    r.step('observe', { asset: 'B-21', source: 'speech+camera' }, 'checker');
    r.step('observe', { asset: 'B-12', source: 'speech' }, 'checker');
    r.step('confirm', { asset: 'B-12' }); r.step('confirm', { asset: 'B-12' }, 'checker');
    expect(r.step('propose_spare', { sku: 'SK-21' }).ok).toBe(false);
    r.step('propose_spare', { sku: 'SK-12' });
    r.step('stores_readback', { sku: 'SK-21' }, 'stores'); r.step('stores_readback', { sku: 'SK-12' }, 'stores'); r.step('stores_confirm', {}, 'stores');
    r.step('record_progress', { text: 'Old seal removed', kind: 'progress' });
    r.step('attach_evidence', { kind: 'part_tag', uri: '/api/evidence/t', read: 'SK-12' });
    r.step('submit_for_review', {});
    r.step('attach_evidence', { kind: 'completion_photo', uri: '/api/evidence/p' });
    r.step('submit_for_review', {});
    r.step('return_job', { reason: 'Retake photo' }, 'supervisor');
    r.step('attach_evidence', { kind: 'completion_photo', uri: '/api/evidence/p2' }, 'checker');
    r.step('submit_for_review', {}, 'checker');
    r.step('approve_closure', {}, 'supervisor'); r.step('approve_closure', {}, 'supervisor');
    r.step('confirm', { asset: 'B-12' }, 'field', 1);

    const stored = r.state.order;
    expect(stored.closure).toBeDefined();
    const frames = replay(r.seed.orders.find(o => o.id === 'WO-1042')!, stored.audit);
    expect(frames).toHaveLength(stored.audit.length);
    expect(frames.every(f => f.consistent)).toBe(true);
    const last = frames.at(-1)!.order;
    expect(last.revision).toBe(stored.revision);
    expect(last.holds).toEqual(stored.holds);
    expect(last.reservation).toEqual(stored.reservation);
    expect(last.closure).toEqual(stored.closure);
    expect(last).toEqual(stored);
    expect(frames.at(-1)!.inventory['SK-12']).toEqual(r.state.inventory['SK-12']);
    expect(replayMatches(stored, frames)).toBe(true);
  });

  it('rebuilds stale revision failures and server-side evidence rejections', () => {
    const r = run();
    r.step('observe', { asset: 'B-12', source: 'scan' }); r.step('observe', { asset: 'B-12', source: 'scan' }, 'checker');
    expect(r.step('confirm', { asset: 'B-12' }, 'field', 1)).toMatchObject({ code: 'STALE_REVISION' });
    const stored = structuredClone(r.state.order);
    stored.audit.push({ seq: stored.audit.length + 1, at: '2026-12-04T02:00:00.000Z', actor: { role: 'field', userId: 'field-1', displayName: 'field', via: 'live' }, command: 'attach_evidence', args: { kind: 'completion_photo', uri: 'x' }, ok: false, code: 'EVIDENCE_UNKNOWN', message: 'Evidence was not uploaded for this order.', revisionBefore: stored.revision, revisionAfter: stored.revision, idempotencyKey: 'z', holdChanges: { added: [], cleared: [], falseCleared: 0 } });
    const frames = replay(r.seed.orders[0]!, stored.audit);
    expect(replayMatches(stored, frames)).toBe(true);
  });

  it('does not match when the log or the stored order was edited', () => {
    const r = run();
    r.step('observe', { asset: 'B-21', source: 'scan' });
    const stored = r.state.order;
    const tampered = structuredClone(stored); tampered.audit[0]!.args = { asset: 'B-12', source: 'scan' };
    expect(replayMatches(stored, replay(r.seed.orders[0]!, tampered.audit))).toBe(false);
    const forged = structuredClone(stored); forged.holds = [];
    expect(replayMatches(forged, replay(r.seed.orders[0]!, stored.audit))).toBe(false);
  });

  it('replays a seeded order whose seed observations carry the seed time', () => {
    const r = run('WO-1043');
    r.step('propose_spare', { sku: 'SK-31' });
    const stored = r.state.order;
    const otherSeed = createSeed('2027-01-01T00:00:00.000Z').orders.find(o => o.id === 'WO-1043')!;
    expect(replayMatches(stored, replay(otherSeed, stored.audit))).toBe(true);
  });
});
