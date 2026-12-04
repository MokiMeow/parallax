import type { Inventory, WorkOrder } from '@parallax/core';
export interface OrderChange { order: WorkOrder; inventory: Inventory }
export type ChangeListener = (change: OrderChange) => void | Promise<void>;
export class OrderBus {
  private listeners = new Set<ChangeListener>();
  onOrderChange(cb: ChangeListener): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  emit(change: OrderChange): void {
    for (const cb of this.listeners) {
      // A broken observer must not turn an already committed command into a failed response.
      try { void Promise.resolve(cb(structuredClone(change))).catch(() => undefined); } catch { /* Observer is isolated from the transaction. */ }
    }
  }
}
export const orderBus = new OrderBus();
export const onOrderChange = (cb: ChangeListener): (() => void) => orderBus.onOrderChange(cb);
