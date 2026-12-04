import { createHash } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { apply, createSeed, type Applied, type Command, type Context, type Inventory, type Result, type Role, type WorkOrder } from '@parallax/core';

export interface Execution extends Applied { replayed: boolean }
/** One finished spoken (or typed) utterance in a work order conversation. toolCallId is the idempotencyKey of the audit event it led to. */
export interface Utterance { id: string; orderId: string; role: Role; actor: string; speaker: 'person' | 'gemini'; text: string; lang?: string; at: string; toolCallId?: string }
export const TRANSCRIPT_CAP = 200;
const capped = (items: Utterance[]) => items.slice(-TRANSCRIPT_CAP);
export interface Repo {
  listOrders(): Promise<WorkOrder[]>;
  getOrder(id: string): Promise<WorkOrder | undefined>;
  getInventory(): Promise<Inventory>;
  execute(orderId: string, command: Command, ctx: Context, rejection?: Result): Promise<Execution>;
  reset(now: string): Promise<void>;
  appendUtterance(utterance: Utterance): Promise<void>;
  listTranscript(orderId: string): Promise<Utterance[]>;
}
export class OrderNotFound extends Error { constructor() { super('Order not found.'); } }
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const keyFor = (id: string, ctx: Context) => hash(JSON.stringify([id, ctx.idempotencyKey]));

// Server-only checks still commit an audited, idempotent rejection in the same transaction.
function executeRules(order: WorkOrder, inventory: Inventory, command: Command, ctx: Context, rejection?: Result): Applied {
  if (!rejection) return apply({ order, inventory }, command, ctx);
  const next = structuredClone(order);
  next.audit.push({ seq: next.audit.length + 1, at: ctx.now, actor: structuredClone(ctx.actor), command: command.command, args: structuredClone(command.args), ok: false, code: rejection.code, message: rejection.message, revisionBefore: order.revision, revisionAfter: order.revision, idempotencyKey: ctx.idempotencyKey, ...(ctx.timing ? { timing: structuredClone(ctx.timing) } : {}), holdChanges: { added: [], cleared: [], falseCleared: 0 } });
  return { order: next, inventory: structuredClone(inventory), result: rejection };
}

export class MemoryRepo implements Repo {
  private orders: Map<string, WorkOrder>;
  private inventory: Inventory;
  private idempotency = new Map<string, Applied>();
  private transcripts = new Map<string, Utterance[]>();
  private tail: Promise<unknown> = Promise.resolve();
  // Useful for asserting that a replay does not write even an audit record.
  writes = 0;
  constructor(seed = createSeed()) {
    this.orders = new Map(seed.orders.map(o => [o.id, structuredClone(o)]));
    this.inventory = structuredClone(seed.inventory);
  }
  private async locked<T>(action: () => T | Promise<T>): Promise<T> {
    const next = this.tail.then(action);
    this.tail = next.catch(() => undefined);
    return next;
  }
  async listOrders(): Promise<WorkOrder[]> { await this.tail; return structuredClone([...this.orders.values()]); }
  async getOrder(id: string): Promise<WorkOrder | undefined> { await this.tail; return structuredClone(this.orders.get(id)); }
  async getInventory(): Promise<Inventory> { await this.tail; return structuredClone(this.inventory); }
  async execute(orderId: string, command: Command, ctx: Context, rejection?: Result): Promise<Execution> {
    return this.locked(() => {
      const key = keyFor(orderId, ctx);
      const previous = this.idempotency.get(key);
      if (previous) return { ...structuredClone(previous), replayed: true };
      const order = this.orders.get(orderId);
      if (!order) throw new OrderNotFound();
      const applied = executeRules(order, this.inventory, command, ctx, rejection);
      this.orders.set(orderId, applied.order);
      this.inventory = applied.inventory;
      this.idempotency.set(key, structuredClone(applied));
      this.writes++;
      return { ...structuredClone(applied), replayed: false };
    });
  }
  async reset(now: string): Promise<void> {
    await this.locked(() => {
      const seed = createSeed(now);
      this.orders = new Map(seed.orders.map(o => [o.id, o])); this.inventory = seed.inventory;
      this.idempotency.clear(); this.transcripts.clear(); this.writes++;
    });
  }
  // Transcript writes are a sibling store: they never touch the order record, revision or audit trail.
  async appendUtterance(utterance: Utterance): Promise<void> {
    await this.locked(() => { this.transcripts.set(utterance.orderId, capped([...(this.transcripts.get(utterance.orderId) ?? []), structuredClone(utterance)])); });
  }
  async listTranscript(orderId: string): Promise<Utterance[]> { await this.tail; return structuredClone(this.transcripts.get(orderId) ?? []); }
}

export class FirestoreRepo implements Repo {
  constructor(private readonly db: Firestore) {}
  async initialize(now: string): Promise<void> { await this.seedTransaction(now, false); }
  private async seedTransaction(now: string, force: boolean): Promise<void> {
    const generation = this.db.collection('idempotency').doc('_generation');
    await this.db.runTransaction(async tx => {
      const current = await tx.get(generation);
      if (current.exists && !force) return;
      const seed = createSeed(now);
      for (const order of seed.orders) { tx.set(this.db.collection('orders').doc(order.id), order); if (force) tx.set(this.db.collection('transcripts').doc(order.id), { items: [] }); }
      for (const item of Object.values(seed.inventory)) tx.set(this.db.collection('inventory').doc(item.sku), item);
      tx.set(generation, { value: Number(current.data()?.value ?? 0) + 1 });
    });
  }
  async listOrders(): Promise<WorkOrder[]> { return (await this.db.collection('orders').get()).docs.map(d => d.data() as WorkOrder); }
  async getOrder(id: string): Promise<WorkOrder | undefined> {
    const snap = await this.db.collection('orders').doc(id).get();
    return snap.exists ? snap.data() as WorkOrder : undefined;
  }
  async getInventory(): Promise<Inventory> {
    return Object.fromEntries((await this.db.collection('inventory').get()).docs.map(d => [d.id, d.data()] )) as Inventory;
  }
  async execute(orderId: string, command: Command, ctx: Context, rejection?: Result): Promise<Execution> {
    return this.db.runTransaction(async tx => {
      // Reset and commands lock the same generation doc. Old replay keys cannot cross a reset.
      const generation = await tx.get(this.db.collection('idempotency').doc('_generation'));
      const idem = this.db.collection('idempotency').doc(hash(`${generation.data()?.value ?? 0}:${keyFor(orderId, ctx)}`));
      const orderRef = this.db.collection('orders').doc(orderId);
      const [orderSnap, replay] = await tx.getAll(orderRef, idem);
      if (!orderSnap?.exists) throw new OrderNotFound();
      const order = orderSnap.data() as WorkOrder;
      const skus = new Set([order.approvedSku, ...(order.reservation ? [order.reservation.sku] : []), ...('sku' in command.args ? [command.args.sku] : [])]);
      // Asset correction also needs the target asset's approved kit from the fixed catalogue.
      if (command.command === 'change_expected_asset') {
        const target = Object.values(createSeed().inventory).find(item => item.fits.includes(command.args.asset));
        if (target) skus.add(target.sku);
      }
      // Unknown SKUs containing path separators are catalogue misses, never document paths.
      const refs = [...skus].filter(sku => sku && !sku.includes('/')).map(sku => this.db.collection('inventory').doc(sku));
      const items = refs.length ? await tx.getAll(...refs) : [];
      const inventory = Object.fromEntries(items.filter(d => d.exists).map(d => [d.id, d.data()])) as Inventory;
      if (replay?.exists) return { order, inventory, result: (replay.data() as { result: Result }).result, replayed: true };
      const applied = executeRules(order, inventory, command, ctx, rejection);
      tx.set(orderRef, applied.order);
      for (const item of Object.values(applied.inventory)) {
        if (JSON.stringify(item) !== JSON.stringify(inventory[item.sku])) tx.set(this.db.collection('inventory').doc(item.sku), item);
      }
      tx.set(idem, { result: applied.result, revision: applied.order.revision, orderId, createdAt: ctx.now });
      return { ...applied, replayed: false };
    });
  }
  async reset(now: string): Promise<void> { await this.seedTransaction(now, true); }
  async appendUtterance(utterance: Utterance): Promise<void> {
    const ref = this.db.collection('transcripts').doc(utterance.orderId);
    await this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const items = ((snap.data() as { items?: Utterance[] } | undefined)?.items ?? []);
      tx.set(ref, { items: capped([...items, utterance]) });
    });
  }
  async listTranscript(orderId: string): Promise<Utterance[]> {
    const snap = await this.db.collection('transcripts').doc(orderId).get();
    return snap.exists ? ((snap.data() as { items?: Utterance[] }).items ?? []) : [];
  }
}
