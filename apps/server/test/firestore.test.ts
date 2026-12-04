import { describe, expect, it } from 'vitest';
import type { Firestore } from '@google-cloud/firestore';
import { createSeed, type Context } from '@parallax/core';
import { FirestoreRepo } from '../src/repo.js';
import { FirestoreEvidenceIndex, CloudEvidenceStore, MemoryEvidenceStore } from '../src/evidence.js';
import { createCommandExecutor } from '../src/commands.js';
import { OrderBus } from '../src/bus.js';

// A transaction contract double, not a claim that a cloud integration was exercised.
class TransactionDb {
  data = new Map<string, unknown>();
  transactions: { reads: string[]; writes: string[] }[] = [];
  retryNext = false;
  failWritePath?: string;
  private queue: Promise<unknown> = Promise.resolve();
  collection(name: string) { return { path: name, doc: (id: string) => {
    if (id.includes('/')) throw new Error('A document ID cannot contain a slash');
    const path = `${name}/${id}`;
    return { path, get: async () => this.snap(path), set: async (value: unknown) => { this.data.set(path, structuredClone(value)); } };
  } }; }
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
        const tx = { get, getAll: (...refs: { path: string }[]) => Promise.all(refs.map(get)), set: (ref: { path: string }, value: unknown) => {
          if (ref.path.startsWith(this.failWritePath ?? '\0')) throw new Error('Synthetic write failure');
          attempt.writes.push(ref.path); pending.set(ref.path, structuredClone(value));
        } };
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
  it('W3: unknown evidence rejection is atomic, retry safe, audited and replayed without writes', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const before = structuredClone(db.data.get('orders/WO-1042')); const inventory = structuredClone(db.data.get('inventory/SK-12'));
    const bus = new OrderBus(); let events = 0; bus.onOrderChange(() => { events++; });
    const execute = createCommandExecutor(repo, bus); db.retryNext = true;
    const first = await execute('WO-1042', 'attach_evidence', { kind: 'completion_photo', uri: 'gs://invented/photo' }, ctx);
    expect(first.result).toMatchObject({ ok: false, code: 'EVIDENCE_UNKNOWN' });
    expect(first.order).toEqual({ ...before as object, audit: first.order.audit }); expect(first.order.audit).toHaveLength(1);
    expect(first.order.audit[0]).toMatchObject({ command: 'attach_evidence', code: 'EVIDENCE_UNKNOWN', ok: false });
    expect(db.data.get('inventory/SK-12')).toEqual(inventory); expect(events).toBe(1);
    const replay = await execute('WO-1042', 'attach_evidence', { kind: 'completion_photo', uri: 'gs://invented/photo' }, ctx);
    expect(replay.result).toEqual(first.result); expect(replay.replayed).toBe(true); expect(events).toBe(1); expect(db.transactions.at(-1)!.writes).toEqual([]);
    const snapshot = structuredClone([...db.data]); db.failWritePath = 'idempotency/';
    await expect(execute('WO-1042', 'attach_evidence', { kind: 'completion_photo', uri: 'gs://invented/photo' }, { ...ctx, idempotencyKey: 'failure' })).rejects.toThrow('Synthetic write failure');
    expect([...db.data]).toEqual(snapshot); expect(events).toBe(1);
  });
  it('W3: Firestore evidence index persists exact metadata across Cloud store instances', async () => {
    const db = new TransactionDb();
    const storage = { bucket: () => ({ file: () => ({ save: async () => undefined, getSignedUrl: async () => ['https://storage.example.test/signed'] }) }) } as unknown as ConstructorParameters<typeof CloudEvidenceStore>[1];
    const first = new CloudEvidenceStore('bucket', storage, new FirestoreEvidenceIndex(db.asFirestore()));
    const location = await first.put('WO-1042', Buffer.from([255,216,255,217]), Date.parse(ctx.now));
    const records = [...db.data].filter(([path]) => path.startsWith('evidence/')); expect(records).toHaveLength(1);
    expect(records[0]![1]).toEqual({ orderId: 'WO-1042', uri: location.uri, id: expect.any(String), createdAt: new Date(ctx.now).toISOString() });
    const second = new CloudEvidenceStore('bucket', storage, new FirestoreEvidenceIndex(db.asFirestore()));
    expect(await second.owns('WO-1042', location.uri)).toBe(true); expect(await second.owns('WO-1043', location.uri)).toBe(false);
    expect(await second.readUrl('WO-1042', location.uri, Date.parse(ctx.now))).toBe(location.url);
    expect(await second.owns('WO-1042', 'gs://bucket/evidence/WO-1042/fabricated.jpg')).toBe(false);
  });
  it('W3: Memory evidence records order, URI, ID and creation time and fails closed if indexing fails', async () => {
    const records: unknown[] = []; const index = { record: async (value: unknown) => { records.push(value); }, find: async () => undefined };
    const store = new MemoryEvidenceStore(index); const location = await store.put('WO-1042', Buffer.from([255,216,255,217]), Date.parse(ctx.now));
    expect(records).toEqual([{ orderId: 'WO-1042', uri: location.uri, id: location.uri.split('/').at(-1), createdAt: new Date(ctx.now).toISOString() }]);
    const failed = new MemoryEvidenceStore({ ...index, record: async () => { throw new Error('Index unavailable'); } });
    await expect(failed.put('WO-1042', Buffer.from([255,216,255,217]), Date.parse(ctx.now))).rejects.toThrow('Index unavailable');
  });
  it('W3: correcting expected asset reads its target kit and unknown path-like SKU never becomes a document path', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const changed = await repo.execute('WO-1042', { command: 'change_expected_asset', args: { asset: 'B-21', reason: 'correct reference' } }, { ...ctx, actor: { ...ctx.actor, role: 'supervisor' } });
    expect(changed.result.ok).toBe(true); expect(changed.order.approvedSku).toBe('SK-21');
    expect(db.transactions.at(-1)!.reads.filter(p => p.startsWith('inventory'))).toEqual(['inventory/SK-12', 'inventory/SK-21']);
    const result = await repo.execute('WO-1043', { command: 'propose_spare', args: { sku: 'nested/collection/doc' } }, { ...ctx, idempotencyKey: 'unknown-path' });
    expect(result.result.code).toBe('UNKNOWN_SPARE');
  });
  it('W3: reads only approved, reserved and argument SKUs, never the inventory collection', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const seed = createSeed(); const order = seed.orders[0]!;
    order.reservation = { sku: 'SK-21', qty: 1, state: 'proposed', proposedBy: 'f', proposedAt: ctx.now, proposedRevision: 1 };
    db.data.set('orders/WO-1042', order);
    await repo.execute('WO-1042', { command: 'propose_spare', args: { sku: 'SK-31' } }, ctx);
    expect(db.transactions.at(-1)!.reads.filter(p => p.startsWith('inventory'))).toEqual(['inventory/SK-12', 'inventory/SK-21', 'inventory/SK-31']);
  });
  it('W3: idempotency stores compact receipts and replay returns the current order without writes', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const first = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx);
    const idemPath = db.transactions.at(-1)!.writes.find(p => p.startsWith('idempotency/'))!;
    expect(db.data.get(idemPath)).toEqual({ result: first.result, revision: 2, orderId: 'WO-1042', createdAt: ctx.now });
    const current = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-21', source: 'scan' } }, { ...ctx, idempotencyKey: 'later' });
    const replay = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx);
    expect(replay.order).toEqual(current.order); expect(replay.result).toEqual(first.result); expect(replay.replayed).toBe(true);
    expect(db.transactions.at(-1)!.writes).toEqual([]);
  });
  it('reads order, inventory and idempotency before writing order and replay result in one transaction', async () => {
    const db = new TransactionDb(); const repo = new FirestoreRepo(db.asFirestore()); await repo.initialize(ctx.now);
    const result = await repo.execute('WO-1042', { command: 'observe', args: { asset: 'B-12', source: 'scan' } }, ctx);
    expect(result.order.revision).toBe(2);
    const tx = db.transactions.at(-1)!;
    expect(tx.reads).toContain('orders/WO-1042'); expect(tx.reads).toContain('inventory/SK-12'); expect(tx.reads).not.toContain('inventory'); expect(tx.reads.filter(p => p.startsWith('idempotency/'))).toHaveLength(2);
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
