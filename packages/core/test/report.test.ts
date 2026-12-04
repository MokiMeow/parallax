import { describe, expect, it } from 'vitest';
import { apply, createSeed, mistakesStopped, type Command, type Context, type Role, type State } from '../src/index.js';

describe('mistakes stopped report', () => {
  it('lists blocked commands with the rule, the would-have text and the resolution', () => {
    const seed = createSeed();
    let state: State = { order: seed.orders[0]!, inventory: seed.inventory };
    let n = 0;
    const step = (command: Command['command'], args: Record<string, unknown>, role: Role = 'field') => {
      const ctx: Context = { actor: { role, userId: `${role}-1`, displayName: role, via: 'live' }, now: new Date(Date.UTC(2026, 11, 4, 1, 0, n++)).toISOString(), idempotencyKey: `k${n}`, expectedRevision: state.order.revision };
      const a = apply(state, { command, args } as Command, ctx);
      state = { order: a.order, inventory: a.inventory };
    };
    step('observe', { asset: 'B-12', source: 'scan' });
    step('observe', { asset: 'B-21', source: 'scan' }, 'checker');
    step('observe', { asset: 'B-12', source: 'scan' }, 'checker');
    step('confirm', { asset: 'B-12' }); step('confirm', { asset: 'B-12' }, 'checker');
    step('propose_spare', { sku: 'SK-21' });
    step('propose_spare', { sku: 'SK-12' });
    const report = mistakesStopped([state.order]);
    expect(report.total).toBe(1);
    expect(report.byCode).toEqual({ WRONG_SPARE: 1 });
    expect(report.byRole).toEqual({ field: 1 });
    const [item] = report.items;
    expect(item!.wouldHave).toBe('SK-21 kit requested for pump B-12.');
    expect(item!.rule.code).toBe('WRONG_SPARE');
    expect(item!.resolution?.kind).toBe('retried');
  });

  it('resolves a hold by the event that cleared it', () => {
    const seed = createSeed();
    let state: State = { order: seed.orders[0]!, inventory: seed.inventory };
    let n = 0;
    const step = (command: Command['command'], args: Record<string, unknown>, role: Role = 'field') => {
      const ctx: Context = { actor: { role, userId: `${role}-1`, displayName: role, via: 'live' }, now: new Date(Date.UTC(2026, 11, 4, 1, 0, n++)).toISOString(), idempotencyKey: `k${n}`, expectedRevision: state.order.revision };
      const a = apply(state, { command, args } as Command, ctx);
      state = { order: a.order, inventory: a.inventory };
    };
    step('observe', { asset: 'ZZ-99', source: 'scan' });
    step('observe', { asset: 'B-12', source: 'scan' });
    const [item] = mistakesStopped([state.order]).items;
    expect(item).toMatchObject({ code: 'TAG_UNCLEAR', holdsAdded: ['TAG_UNCLEAR'] });
    expect(item!.resolution).toMatchObject({ kind: 'hold_cleared', code: 'TAG_UNCLEAR' });
  });
});
