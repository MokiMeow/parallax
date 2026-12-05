import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { apply, closureMissing, createSeed, isVerified, metrics, statusOf, type Command, type Context, type Role, type State } from '../src/index.js';

function harness(id = 'WO-1042') {
  const seed = createSeed();
  let state: State = { order: seed.orders.find(o => o.id === id)!, inventory: seed.inventory };
  let count = 0;
  const step = (command: Command['command'], args: Record<string, unknown> = {}, role: Role = 'field', expectedRevision = state.order.revision) => {
    const ctx: Context = { actor: { role, userId: `${role}-1`, displayName: role, via: role === 'supervisor' ? 'enterprise' : 'live' }, now: new Date(Date.UTC(2026,11,4,0,0,count++)).toISOString(), idempotencyKey: `k${count}`, expectedRevision, timing: { latencyMs: count * 10 } };
    const applied = apply(state, { command, args } as Command, ctx);
    state = { order: applied.order, inventory: applied.inventory };
    return applied.result;
  };
  const verify = () => {
    step('observe', { asset: state.order.expectedAsset, source: 'scan' });
    step('observe', { asset: state.order.expectedAsset, source: 'scan' }, 'checker');
    step('confirm', { asset: state.order.expectedAsset });
    step('confirm', { asset: state.order.expectedAsset }, 'checker');
  };
  const reserve = () => { verify(); step('propose_spare', { sku: state.order.approvedSku }); step('stores_readback', { sku: state.order.approvedSku }, 'stores'); step('stores_confirm', {}, 'stores'); };
  const evidence = () => { step('attach_evidence', { kind: 'completion_photo', uri: '/api/evidence/photo' }); step('attach_evidence', { kind: 'part_tag', uri: '/api/evidence/tag', read: state.order.reservation?.sku }); };
  return { get state() { return state; }, step, verify, reserve, evidence };
}
function freeze(value: unknown): void { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } }

describe('W3 review regressions', () => {
  it('same expected asset is a DUPLICATE preserving revision and all operational state', () => {
    const h = harness(); h.reserve(); h.evidence(); const before = structuredClone(h.state);
    expect(h.step('change_expected_asset', { asset: 'B-12', reason: 'same asset' }, 'supervisor')).toMatchObject({ ok: true, code: 'DUPLICATE' });
    expect(h.state).toEqual({ ...before, order: { ...before.order, audit: h.state.order.audit } });
    expect(h.state.order.audit).toHaveLength(before.order.audit.length + 1);
  });
  it('closed approval returns the same receipt with a stale revision and never consumes twice', () => {
    const h = harness(); h.reserve(); h.evidence(); h.step('submit_for_review');
    const first = h.step('approve_closure', {}, 'supervisor'); const before = structuredClone(h.state);
    expect(h.step('approve_closure', {}, 'supervisor', 1)).toMatchObject({ ok: true, code: 'DUPLICATE', receiptId: first.receiptId });
    expect(h.state).toEqual({ ...before, order: { ...before.order, audit: h.state.order.audit } });
    expect(h.step('approve_closure', {}, 'field', 1).ok).toBe(false);
  });
  it.each(['hold-first', 'exception-first'] as const)('worker hold reasons merge and resume is role scoped: %s', sequence => {
    const h = harness();
    const hold = () => h.step('hold', { reason: 'Stop for inspection' });
    const exception = () => h.step('record_progress', { kind: 'exception', text: 'Seal is leaking' });
    if (sequence === 'hold-first') { hold(); exception(); } else { exception(); hold(); }
    h.step('hold', { reason: 'Checker needs a second look' }, 'checker');
    const holds = h.state.order.holds.filter(v => v.code === 'WORKER_HOLD'); expect(holds).toHaveLength(2);
    expect(holds.find(v => v.role === 'field')?.message).toBe(sequence === 'hold-first' ? 'Stop for inspection; Seal is leaking' : 'Seal is leaking; Stop for inspection');
    h.step('resume');
    expect(h.state.order.holds.filter(v => v.code === 'WORKER_HOLD')).toMatchObject([{ role: 'checker', message: 'Checker needs a second look' }]);
    h.step('resume', {}, 'checker'); expect(h.state.order.holds).toEqual([]);
  });
});

describe('contract checks and Python ports', () => {
  // Python: test_wrong_asset_holds
  it('ASSET_MISMATCH: wrong asset blocks confirmation and raises observation hold', () => {
    const h = harness(); h.step('observe', { asset: 'B-21', source: 'camera' }, 'checker');
    expect(h.state.order.holds.map(v => v.code)).toContain('ASSET_MISMATCH');
    expect(h.step('confirm', { asset: 'B-12' }).code).toBe('ASSET_MISMATCH');
  });
  // Python: test_corrected_reference_requires_current_confirmations
  it('STALE_REVISION and NOT_VERIFIED: corrected reference needs new confirmations', () => {
    const h = harness(); h.verify(); h.step('observe', { asset: 'B-21', source: 'speech' }, 'checker');
    expect(h.state.order.confirmations).toEqual({});
    expect(h.step('confirm', { asset: 'B-12' }, 'checker', 1).code).toBe('STALE_REVISION');
    expect(h.step('propose_spare', { sku: 'SK-12' }).code).toBe('NOT_VERIFIED');
  });
  // Python: test_wrong_spare_and_out_of_stock_are_blocked
  it('WRONG_SPARE and NO_STOCK: compatibility and stock are checked before proposing', () => {
    const h = harness(); h.verify();
    expect(h.step('propose_spare', { sku: 'SK-21' })).toMatchObject({ ok: false, code: 'WRONG_SPARE', message: expect.stringContaining('SK-12') });
    expect(h.state.order.reservation).toBeUndefined();
    const other = harness('WO-1043');
    expect(other.step('propose_spare', { sku: 'SK-31' }).code).toBe('NO_STOCK');
    expect(other.state.order.holds[0]?.code).toBe('NO_STOCK');
  });
  // Python: test_model_proposal_without_approval_cannot_reserve
  it('proposal alone never reserves stock and only stores can confirm', () => {
    const h = harness(); h.verify(); h.step('propose_spare', { sku: 'SK-12' });
    expect(h.state.inventory['SK-12']?.reserved).toBe(0);
    expect(h.step('stores_confirm').code).toBe('NOT_AUTHORIZED');
    expect(h.step('stores_confirm', {}, 'stores').code).toBe('READBACK_MISMATCH');
  });
  // Python: test_duplicate_reservation_writes_once
  it('DUPLICATE: proposing and confirming the same kit reserves once', () => {
    const h = harness(); h.reserve();
    expect(h.step('propose_spare', { sku: 'SK-12' }).code).toBe('DUPLICATE');
    expect(h.step('stores_confirm', {}, 'stores').code).toBe('DUPLICATE');
    expect(h.state.inventory['SK-12']?.reserved).toBe(1);
  });
  // Python: test_change_after_reservation_blocks_stale_writes
  it('asset change after reservation holds stock and blocks closure until reaffirmed', () => {
    const h = harness(); h.reserve(); h.evidence(); const revision = h.state.order.revision;
    h.step('observe', { asset: 'B-21', source: 'speech' }, 'checker');
    expect(h.state.order.reservation?.state).toBe('held_for_review');
    expect(h.state.order.holds.map(v => v.code)).toContain('ASSET_CHANGED_AFTER_RESERVATION');
    expect(h.state.order.evidence).toEqual({});
    expect(h.step('attach_evidence', { kind: 'completion_photo', uri: '/api/evidence/old' }, 'field', revision).code).toBe('STALE_REVISION');
    expect(h.step('approve_closure', {}, 'supervisor').code).toBe('CLOSURE_BLOCKED');
    expect(h.step('reaffirm_reservation', {}, 'stores').code).toBe('NOT_VERIFIED');
    h.verify();
    expect(h.step('submit_for_review').ok).toBe(false);
    expect(h.step('reaffirm_reservation', {}, 'stores').ok).toBe(true);
    h.evidence(); expect(h.step('submit_for_review').ok).toBe(true);
    expect(h.step('approve_closure', {}, 'supervisor').ok).toBe(true);
    expect(h.state.inventory['SK-12']).toMatchObject({ onHand: 1, reserved: 0 });
  });
  // Python: test_missing_photo_or_wrong_part_prevents_closure
  it('EVIDENCE_MISSING and PART_TAG_MISMATCH: absent photo or wrong tag prevents closure', () => {
    const h = harness(); h.reserve();
    h.step('attach_evidence', { kind: 'part_tag', uri: '/api/evidence/tag', read: 'SK-21' });
    expect(h.state.order.evidence.partTag?.matches).toBe(false);
    expect(h.state.order.holds.map(v => v.code)).toContain('PART_TAG_MISMATCH');
    expect(h.step('submit_for_review')).toMatchObject({ ok: false, code: 'EVIDENCE_MISSING', missing: expect.arrayContaining(['completion_photo', 'part_tag', 'holds']) });
    expect(h.step('approve_closure', {}, 'supervisor').code).toBe('CLOSURE_BLOCKED');
    h.evidence(); expect(h.state.order.holds.some(v => v.code === 'PART_TAG_MISMATCH')).toBe(false);
    expect(h.step('submit_for_review').ok).toBe(true);
  });
  // Python: test_only_supervisor_can_close_verified_work
  it('NOT_AUTHORIZED: only supervisor may approve pending verified work', () => {
    const h = harness(); h.reserve(); h.evidence(); h.step('submit_for_review');
    for (const role of ['field', 'checker', 'stores'] as const) expect(h.step('approve_closure', {}, role).code).toBe('NOT_AUTHORIZED');
    expect(h.step('approve_closure', {}, 'supervisor').ok).toBe(true);
  });
  // Python: test_complete_lifecycle_consumes_one_kit
  it('WO-1042 full story: stale correction, readback, return, resubmit, receipt, one kit consumed', () => {
    const h = harness();
    h.step('observe', { asset: 'B-21', source: 'camera' }, 'checker');
    h.step('hold', { reason: 'Check lookalike tag' }, 'checker');
    h.step('observe', { asset: 'B-12', source: 'scan' });
    expect(h.step('observe', { asset: 'B-12', source: 'speech+camera' }, 'checker', 1).ok).toBe(true);
    h.step('resume', {}, 'checker');
    h.step('confirm', { asset: 'B-12' }); h.step('confirm', { asset: 'B-12' }, 'checker');
    expect(h.step('propose_spare', { sku: 'SK-21' }).code).toBe('WRONG_SPARE');
    expect(h.step('propose_spare', { sku: 'SK-12' }).ok).toBe(true);
    expect(h.step('stores_readback', { sku: 'SK-21' }, 'stores').code).toBe('READBACK_MISMATCH');
    expect(h.state.order.reservation?.readback?.matched).toBe(false);
    expect(h.step('stores_readback', { sku: 'SK-12' }, 'stores').ok).toBe(true);
    h.step('stores_confirm', {}, 'stores'); h.evidence(); h.step('submit_for_review');
    expect(h.step('return_job', { reason: 'Please recheck the photo' }, 'supervisor').ok).toBe(true);
    expect(h.state.order.review?.state).toBe('returned');
    expect(h.step('submit_for_review').ok).toBe(true);
    const result = h.step('approve_closure', {}, 'supervisor');
    expect(result.ok).toBe(true);
    const expected = createHash('sha256').update(`WO-1042:${h.state.order.revision}:supervisor-1`).digest('hex').slice(0,10);
    expect(result.receiptId).toBe(`RC-${expected}`);
    expect(h.step('approve_closure', {}, 'supervisor').receiptId).toBe(result.receiptId);
    expect(h.state.inventory['SK-12']).toMatchObject({ onHand: 1, reserved: 0 });
    expect(statusOf(h.state.order)).toBe('closed');
    expect(h.step('record_progress', { text: 'late write', kind: 'progress' }).code).toBe('ORDER_CLOSED');
    const m = metrics([h.state.order]).overall;
    expect(m).toMatchObject({ wrongSpareBlocks: 1, readbackMismatches: 1, returnedJobs: 1 });
    expect(m.timeToConfirmMs).toBeGreaterThan(0);
    expect(m.toolCallLatencyMs.p95).toBeGreaterThan(m.toolCallLatencyMs.p50!);
  });
});

describe('every command rule and invariants', () => {
  it('stale observe and hold apply to current revision; other stale commands reject before role', () => {
    const h = harness(); h.verify();
    expect(h.step('hold', { reason: 'stop' }, 'stores', 1).ok).toBe(true);
    expect(h.state.order.holds[0]?.revision).toBe(h.state.order.revision);
    expect(h.step('observe', { asset: 'B-21', source: 'scan' }, 'checker', 1).ok).toBe(true);
    expect(h.step('confirm', { asset: 'B-12' }, 'stores', 1).code).toBe('STALE_REVISION');
    expect(h.step('confirm', { asset: 'B-12' }, 'stores').code).toBe('NOT_AUTHORIZED');
  });
  it('TAG_UNCLEAR holds are scoped to observing role and valid observation clears that role', () => {
    const h = harness();
    expect(h.step('observe', { asset: 'unknown', source: 'camera' }).code).toBe('TAG_UNCLEAR');
    h.step('observe', { asset: 'unknown', source: 'camera' }, 'checker');
    h.step('observe', { asset: 'B-12', source: 'scan' });
    expect(h.state.order.holds.filter(v => v.code === 'TAG_UNCLEAR')).toHaveLength(1);
    h.step('observe', { asset: 'B-12', source: 'scan' }, 'checker');
    expect(h.state.order.holds).toEqual([]);
  });
  it('same observation and confirmation are no-ops except audit', () => {
    const h = harness(); h.verify(); const rev = h.state.order.revision;
    expect(h.step('observe', { asset: 'B-12', source: 'speech' }).code).toBe('DUPLICATE');
    expect(h.step('confirm', { asset: 'B-12' }).code).toBe('DUPLICATE');
    expect(h.state.order.revision).toBe(rev); expect(isVerified(h.state.order)).toBe(true);
  });
  it('resume removes only the holding role, progress appends notes and exception adds hold', () => {
    const h = harness(); h.step('hold', { reason: 'field pause' }); h.step('hold', { reason: 'checker pause' }, 'checker');
    h.step('resume', {}, 'stores'); expect(h.state.order.holds).toHaveLength(2);
    h.step('resume'); expect(h.state.order.holds).toHaveLength(1);
    h.step('record_progress', { text: 'seal removed', kind: 'progress' });
    h.step('record_progress', { text: 'mount damaged', kind: 'exception' });
    expect(h.state.order.notes).toHaveLength(2); expect(h.state.order.holds).toHaveLength(2);
  });
  it('UNKNOWN_SPARE and RESERVATION_EXISTS reject without replacing a reservation', () => {
    const h = harness(); h.verify();
    expect(h.step('propose_spare', { sku: 'NOPE' }).code).toBe('UNKNOWN_SPARE');
    h.reserve(); h.step('observe', { asset: 'B-21', source: 'scan' }); h.verify();
    expect(h.step('propose_spare', { sku: 'SK-12' }).code).toBe('RESERVATION_EXISTS');
    expect(h.state.inventory['SK-12']?.reserved).toBe(1);
  });
  it('proposed replay returns DUPLICATE; a different compatible active kit returns RESERVATION_EXISTS', () => {
    const h = harness(); h.verify(); h.step('propose_spare', { sku: 'SK-12' });
    expect(h.step('propose_spare', { sku: 'SK-12' }).code).toBe('DUPLICATE');
    h.state.inventory['SK-12-ALT'] = { sku: 'SK-12-ALT', name: 'Alternate approved kit', fits: ['B-12'], onHand: 1, reserved: 0 };
    expect(h.step('propose_spare', { sku: 'SK-12-ALT' }).code).toBe('RESERVATION_EXISTS');
    expect(h.state.order.reservation?.sku).toBe('SK-12'); expect(h.state.inventory['SK-12-ALT']?.reserved).toBe(0);
  });
  it('stores gates require proposed reservation and current matched readback', () => {
    const h = harness(); expect(h.step('stores_readback', { sku: 'SK-12' }, 'stores').code).toBe('RESERVATION_REQUIRED');
    h.verify(); h.step('propose_spare', { sku: 'SK-12' }); h.step('stores_readback', { sku: 'SK-12' }, 'stores');
    h.step('observe', { asset: 'B-21', source: 'speech' }); h.verify();
    expect(h.step('stores_confirm', {}, 'stores').code).toBe('READBACK_MISMATCH');
    expect(h.state.inventory['SK-12']?.reserved).toBe(0);
    h.step('stores_readback', { sku: 'SK-12' }, 'stores'); expect(h.step('stores_confirm', {}, 'stores').ok).toBe(true);
  });
  it('stores confirm rechecks stock after proposal and adds NO_STOCK', () => {
    const h = harness(); h.verify(); h.step('propose_spare', { sku: 'SK-12' }); h.step('stores_readback', { sku: 'SK-12' }, 'stores');
    h.state.inventory['SK-12']!.reserved = 2;
    expect(h.step('stores_confirm', {}, 'stores').code).toBe('NO_STOCK');
    expect(h.state.inventory['SK-12']?.reserved).toBe(2);
  });
  it('release reserved or held kit restores availability exactly once', () => {
    for (const held of [false, true]) {
      const h = harness(); h.reserve();
      if (held) h.step('observe', { asset: 'B-21', source: 'scan' });
      expect(h.step('release_reservation', { reason: 'return to stock' }, 'stores').ok).toBe(true);
      expect(h.state.inventory['SK-12']).toMatchObject({ onHand: 2, reserved: 0 });
      expect(h.step('release_reservation', { reason: 'repeat' }, 'supervisor').code).toBe('DUPLICATE');
      expect(h.state.inventory['SK-12']?.reserved).toBe(0);
    }
  });
  it('release proposed kit does not decrement inventory; evidence needs a current reservation', () => {
    const h = harness(); expect(h.step('attach_evidence', { kind: 'completion_photo', uri: '/api/evidence/x' }).code).toBe('RESERVATION_REQUIRED');
    h.verify(); h.step('propose_spare', { sku: 'SK-12' }); h.step('release_reservation', { reason: 'cancel' }, 'stores');
    expect(h.state.inventory['SK-12']?.reserved).toBe(0);
    h.reserve(); expect(h.step('attach_evidence', { kind: 'part_tag', uri: '/api/evidence/x' }).code).toBe('EVIDENCE_MISSING');
  });
  it('change_expected_asset updates approved SKU, invalidates proof and prevents incompatible reaffirmation', () => {
    const h = harness(); h.reserve(); h.evidence();
    expect(h.step('change_expected_asset', { asset: 'B-21', reason: 'order was wrong' }, 'supervisor').ok).toBe(true);
    expect(h.state.order).toMatchObject({ expectedAsset: 'B-21', approvedSku: 'SK-21', confirmations: {}, evidence: {}, reservation: { state: 'held_for_review' } });
    h.verify(); expect(h.step('reaffirm_reservation', {}, 'stores').code).toBe('WRONG_SPARE');
    expect(h.step('change_expected_asset', { asset: 'unknown', reason: 'bad tag' }, 'supervisor').code).toBe('TAG_UNCLEAR');
    expect(h.step('change_expected_asset', { asset: 'B-12', reason: 'bad role' }).code).toBe('NOT_AUTHORIZED');
  });
  it('return requires pending review, and closure requires all checks including pending review', () => {
    const h = harness(); expect(h.step('return_job', { reason: 'no review' }, 'supervisor').code).toBe('REVIEW_REQUIRED');
    expect(h.step('reaffirm_reservation', {}, 'stores').code).toBe('RESERVATION_REQUIRED');
    h.reserve(); h.evidence(); expect(closureMissing(h.state.order)).toEqual([]);
    expect(h.step('approve_closure', {}, 'supervisor')).toMatchObject({ code: 'CLOSURE_BLOCKED', missing: ['review'] });
  });
  it('apply accepts deep-frozen input and is deterministic without mutation', () => {
    const seed = createSeed(); const state: State = { order: seed.orders[0]!, inventory: seed.inventory };
    const saved = structuredClone(state); freeze(state);
    const ctx: Context = { actor: { role: 'checker', userId: 'c', displayName: 'c', via: 'live' }, now: '2026-12-04T00:00:00Z', idempotencyKey: 'k', expectedRevision: 1 };
    const cmd: Command = { command: 'observe', args: { asset: 'B-12', source: 'scan' } };
    expect(apply(state, cmd, ctx)).toEqual(apply(state, cmd, ctx)); expect(state).toEqual(saved);
  });
  it('rejection changes only audit, audit keeps trusted context and command args cannot override it', () => {
    const h = harness(); const original = structuredClone(h.state);
    h.step('confirm', { asset: 'B-12', role: 'supervisor', expectedRevision: 999 }, 'stores');
    expect({ ...h.state.order, audit: [] }).toEqual(original.order); expect(h.state.inventory).toEqual(original.inventory);
    expect(h.state.order.audit[0]).toMatchObject({ actor: { role: 'stores' }, code: 'NOT_AUTHORIZED', revisionBefore: 1, revisionAfter: 1 });
  });
  it('status first-match precedence covers every state', () => {
    const h = harness(); expect(statusOf(h.state.order)).toBe('verifying'); h.verify(); expect(statusOf(h.state.order)).toBe('verified');
    h.step('propose_spare', { sku: 'SK-12' }); expect(statusOf(h.state.order)).toBe('awaiting_stores');
    h.step('stores_readback', { sku: 'SK-12' }, 'stores'); h.step('stores_confirm', {}, 'stores'); expect(statusOf(h.state.order)).toBe('in_progress');
    h.evidence(); h.step('submit_for_review'); expect(statusOf(h.state.order)).toBe('awaiting_review');
    h.step('hold', { reason: 'stop' }); expect(statusOf(h.state.order)).toBe('on_hold'); h.step('resume');
    h.step('approve_closure', {}, 'supervisor'); expect(statusOf(h.state.order)).toBe('closed');
  });
  it('metrics counts hold transitions, false holds, channels, timing and empty values', () => {
    const h = harness(); h.verify(); h.step('hold', { reason: 'false alarm' }); h.step('resume');
    const m = metrics([h.state.order]);
    expect(m.overall).toMatchObject({ holdsByCode: { WORKER_HOLD: 1 }, falseHolds: 1, commandsByChannel: { live: 6, web: 0, enterprise: 0 }, toolCallLatencyMs: { p50: 30, p95: 60 }, timeToConfirmMs: 3000 });
    expect(metrics([]).overall).toMatchObject({ timeToConfirmMs: null, toolCallLatencyMs: { p50: null, p95: null } });
  });
  it('seed has synthetic history, verified stock-exception order and fresh independent copies', () => {
    const a = createSeed(); const b = createSeed(); a.inventory['SK-12']!.onHand = 0;
    expect(b.inventory['SK-12']?.onHand).toBe(2); expect(statusOf(b.orders[1]!)).toBe('verified'); expect(statusOf(b.orders[2]!)).toBe('closed');
    expect(b.orders[2]?.closure?.at).toBe('2026-12-03T00:00:00.000Z');
  });
  it('a hold raised during a real mismatch does not become a false hold after correction', () => {
    const h = harness(); h.step('observe', { asset: 'B-21', source: 'scan' }, 'checker'); h.step('hold', { reason: 'check mismatch' }); h.verify(); h.step('resume');
    expect(metrics([h.state.order]).overall.falseHolds).toBe(0);
  });
  it('a hold spanning an expected-asset change is never counted as a false hold', () => {
    const h = harness(); h.verify(); h.step('hold', { reason: 'pause' });
    h.step('change_expected_asset', { asset: 'B-21', reason: 'correct order' }, 'supervisor'); h.step('change_expected_asset', { asset: 'B-12', reason: 'restore order' }, 'supervisor');
    h.step('resume'); expect(metrics([h.state.order]).overall.falseHolds).toBe(0);
  });
  it('refreshing a global mismatch from another role counts one active hold episode', () => {
    const h = harness(); h.step('observe', { asset: 'B-21', source: 'camera' }, 'checker'); h.step('observe', { asset: 'B-21', source: 'camera' });
    expect(h.state.order.holds.filter(v => v.code === 'ASSET_MISMATCH')).toHaveLength(1);
    expect(metrics([h.state.order]).overall.holdsByCode.ASSET_MISMATCH).toBe(1);
  });
});

describe('spoken results are plain words and keep the facts', () => {
  it('says who has not read the tag, who disagrees, and how to carry on', () => {
    const h = harness();
    expect(h.step('observe', { asset: 'B-12', source: 'scan' }).say).toBe('Noted, B-12. Now the checker reads the tag too, then you both confirm.');
    expect(h.step('confirm', { asset: 'B-12' }).say).toMatch(/checker has not read the tag/);
    expect(h.step('observe', { asset: 'B-21', source: 'scan' }, 'checker').say).toMatch(/field technician read B-12, so the job is on hold/);
    expect(h.step('confirm', { asset: 'B-12' }).say).toMatch(/One of you read B-12, the other B-21/);
    const r = h.step('hold', { reason: 'check' });
    expect(r.message).toBe('Job held for clarification.');
    expect(r.say).toMatch(/job is stopped/);
    expect(h.step('resume').say).toBe('Hold lifted, you can carry on.');
  });
});
