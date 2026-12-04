import { createHash } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { apply, createSeed, type Applied, type Command, type Context, type Inventory, type WorkOrder } from '@parallax/core';

export interface Execution extends Applied { replayed: boolean }
export interface Repo {
  listOrders(): Promise<WorkOrder[]>;
  getOrder(id: string): Promise<WorkOrder | undefined>;
  getInventory(): Promise<Inventory>;
  execute(orderId: string, command: Command, ctx: Context): Promise<Execution>;
  reset(now: string): Promise<void>;
}
export class OrderNotFound extends Error { constructor() { super('Order not found.'); } }
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const keyFor = (id: string, ctx: Context) => hash(JSON.stringify([id, ctx.idempotencyKey]));

export class MemoryRepo implements Repo {
  private orders: Map<string, WorkOrder>;
  private inventory: Inventory;
  private idempotency = new Map<string, Applied>();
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
  async execute(orderId: string, command: Command, ctx: Context): Promise<Execution> {
    return this.locked(() => {
      const key = keyFor(orderId, ctx);
      const previous = this.idempotency.get(key);
      if (previous) return { ...structuredClone(previous), replayed: true };
      const order = this.orders.get(orderId);
      if (!order) throw new OrderNotFound();
      const applied = apply({ order, inventory: this.inventory }, command, ctx);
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
      this.idempotency.clear(); this.writes++;
    });
  }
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
      for (const order of seed.orders) tx.set(this.db.collection('orders').doc(order.id), order);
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
  async execute(orderId: string, command: Command, ctx: Context): Promise<Execution> {
    return this.db.runTransaction(async tx => {
      // Reset and commands lock the same generation doc. Old replay keys cannot cross a reset.
      const generation = await tx.get(this.db.collection('idempotency').doc('_generation'));
      const idem = this.db.collection('idempotency').doc(hash(`${generation.data()?.value ?? 0}:${keyFor(orderId, ctx)}`));
      const orderRef = this.db.collection('orders').doc(orderId);
      const [orderSnap, replay] = await tx.getAll(orderRef, idem);
      if (replay?.exists) return { ...(replay.data() as Applied), replayed: true };
      if (!orderSnap?.exists) throw new OrderNotFound();
      const items = await tx.get(this.db.collection('inventory'));
      const inventory = Object.fromEntries(items.docs.map(d => [d.id, d.data()])) as Inventory;
      const applied = apply({ order: orderSnap.data() as WorkOrder, inventory }, command, ctx);
      tx.set(orderRef, applied.order);
      for (const item of Object.values(applied.inventory)) {
        if (JSON.stringify(item) !== JSON.stringify(inventory[item.sku])) tx.set(this.db.collection('inventory').doc(item.sku), item);
      }
      tx.set(idem, applied);
      return { ...applied, replayed: false };
    });
  }
  async reset(now: string): Promise<void> { await this.seedTransaction(now, true); }
}
