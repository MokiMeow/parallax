import { describe, expect, it } from 'vitest';
import type { Firestore } from '@google-cloud/firestore';
import { createSeed, type Context } from '@parallax/core';
import { FirestoreRepo } from '../src/repo.js';

// A transaction contract double, not a claim that a cloud integration was exercised.
class TransactionDb {
  data = new Map<string, unknown>();
  transactions: { reads: string[]; writes: string[] }[] = [];
  retryNext = false;
  private queue: Promise<unknown> = Promise.resolve();
  collection(name: string) { return { path: name, doc: (id: string) => ({ path: `${name}/${id}` }) }; }
  private snap(path: string) {
    const data = structuredClone(this.data.get(path));
    return { id: path.split('/').at(-1)!, exists: data !== undefined, data: () => data };
  }
  async runTransaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
    const run = async () => {
      for (;;) {
        const attempt = { reads: [] as string[], writes: [] as string[] }; this.transactions.push(attempt);
        const pending = new Map<string, unknown>();
        const get = async (ref: { path: string }) => {
          if (attempt.writes.length) throw new Error('Read after write in transaction');
          attempt.reads.push(ref.path);
          return ref.path.includes('/') ? this.snap(ref.path) : { docs: [...this.data.keys()].filter(k => k.startsWith(`${ref.path}/`)).map(k => this.snap(k)) };
        };
        const tx = { get, getAll: (...refs: { path: string }[]) => Promise.all(refs.map(get)), set: (ref: { path: string }, value: unknown) => { attempt.writes.push(ref.path); pending.set(ref.path, structuredClone(value)); } };
        const result = await callback(tx);
        if (this.retryNext) { this.retryNext = false; continue; }
        for (const [path, value] of pending) this.data.set(path, value);
        return result;
      }
    };
    const next = this.queue.then(run); this.queue = next.catch(() => undefined); return next;
  }
  asFirestore(): Firestore { return this as unknown as Firestore; }
}
const ctx: Context = { actor: { role: 'field', userId: 'synthetic-worker', displayName: 'Worker', via: 'web' }, now: '2026-12-04T00:00:00Z', idempotencyKey: 'transaction-key', expectedRevision: 1 };

describe('FirestoreRepo transaction contract', () => {
  it('reads order, inventory and idempotency before writing order and replay result in one transaction', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const result = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx);
    expect(result.order.revision).toBe(2);
    const tx = db.transactions.at(-1)!;
    expect(tx.reads).toContain('orders/WO-1042'); expect(tx.reads).toContain('inventory'); expect(tx.reads.filter(p => p.startsWith('idempotency/'))).toHaveLength(2);
    expect(tx.writes).toContain('orders/WO-1042'); expect(tx.writes.filter(p => p.startsWith('idempotency/'))).toHaveLength(1);
    const snapshot = structuredClone([...db.data]); const replay = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx);
    expect(replay).toEqual({ ...result, replayed: true }); expect(db.transactions.at(-1)?.writes).toEqual([]); expect([...db.data]).toEqual(snapshot);
  });
  it('closure atomically writes order, changed inventory and idempotency and is retry-safe', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const seed = createSeed(); const order = seed.orders[0]!; order.confirmations = { field: 1, checker: 1 };
    order.observations = { field: { asset: 'B-12', source: 'scan', at: ctx.now, revision: 1, by: 'f' }, checker: { asset: 'B-12', source: 'scan', at: ctx.now, revision: 1, by: 'c' } };
    order.reservation = { sku: 'SK-12', qty: 1, state: 'reserved', proposedBy: 'f', proposedAt: ctx.now, proposedRevision: 1, reservedRevision: 1 };
    order.evidence = { completionPhoto: { uri: '/api/evidence/photo', at: ctx.now, revision: 1, by: 'f' }, partTag: { uri: '/api/evidence/tag', at: ctx.now, revision: 1, by: 'f', read: 'SK-12', matches: true } };
    order.review = { state: 'pending', at: ctx.now, revision: 1 }; seed.inventory['SK-12']!.reserved = 1;
    db.data.set('orders/WO-1042', order); db.data.set('inventory/SK-12', seed.inventory['SK-12']); db.retryNext = true;
    const supervisor = { ...ctx, actor: { ...ctx.actor, role: 'supervisor' as const, via: 'enterprise' as const } };
    const [first, second] = await Promise.all([repo.execute('WO-1042', { command: 'approve_closure', args: {} }, supervisor), repo.execute('WO-1042', { command: 'approve_closure', args: {} }, supervisor)]);
    expect(first.result.ok).toBe(true); expect(second.replayed).toBe(true); expect(second.result.receiptId).toBe(first.result.receiptId);
    expect(db.data.get('inventory/SK-12')).toMatchObject({ onHand: 1, reserved: 0 });
    expect(db.transactions.at(-2)?.writes).toEqual(expect.arrayContaining(['orders/WO-1042', 'inventory/SK-12', expect.stringMatching(/^idempotency\//)]));
    expect(db.transactions.at(-1)?.writes).toHaveLength(0);
  });
  it('initialization never resets existing data, admin reset changes generation atomically', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    await repo.execute('WO-1042', { command: 'hold', args: { reason: 'before reset' } }, ctx); const generation = db.data.get('idempotency/_generation');
    await repo.initialize(ctx.now); expect(db.transactions.at(-1)?.writes).toEqual([]);
    await repo.reset(ctx.now); expect(db.data.get('idempotency/_generation')).not.toEqual(generation);
    const result = await repo.execute('WO-1042', { command: 'hold', args: { reason: 'after reset' } }, ctx);
    expect(result.replayed).toBe(false); expect(result.order.holds[0]?.message).toBe('after reset'); expect(result.order.audit).toHaveLength(1);
  });
  it('missing order aborts without writes', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    await expect(repo.execute('WO-9999', { command: 'hold', args: { reason: 'missing' } }, ctx)).rejects.toThrow('Order not found');
    expect(db.transactions.at(-1)?.writes).toHaveLength(0);
  });
});
