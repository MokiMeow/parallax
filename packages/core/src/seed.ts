import type { Inventory, WorkOrder } from './types.js';
export const ASSETS = ['B-12', 'B-21', 'C-31'] as const;
export function createSeed(now = '2026-12-04T00:00:00.000Z'): { orders: WorkOrder[]; inventory: Inventory } {
  const inventory: Inventory = {
    'SK-12': { sku: 'SK-12', name: 'Mechanical seal kit, 45 mm', fits: ['B-12'], onHand: 2, reserved: 0 },
    'SK-21': { sku: 'SK-21', name: 'Mechanical seal kit, 50 mm', fits: ['B-21'], onHand: 1, reserved: 0 },
    'SK-31': { sku: 'SK-31', name: 'Bearing kit 6309', fits: ['C-31'], onHand: 0, reserved: 0 },
  };
  function order(id: string, asset: string, sku: string, title: string): WorkOrder {
    return { id, title, task: title, site: 'Unit 3 cooling water bay', expectedAsset: asset, approvedSku: sku, revision: 1, observations: {}, confirmations: {}, notes: [], evidence: {}, holds: [], audit: [] };
  }
  const first = order('WO-1042', 'B-12', 'SK-12', 'Replace mechanical seal, pump B-12');
  const second = order('WO-1043', 'C-31', 'SK-31', 'Replace bearings, booster pump C-31');
  for (const role of ['field', 'checker'] as const) {
    second.observations[role] = { asset: 'C-31', source: 'scan', at: now, revision: 1, by: `seed-${role}` };
    second.confirmations[role] = 1;
  }
  const yesterday = new Date(Date.parse(now) - 86400000).toISOString();
  const history = order('WO-1038', 'B-12', 'SK-12', 'Replace mechanical seal, pump B-12');
  history.closure = { receiptId: 'RC-seed1038', by: 'seed-supervisor', at: yesterday, revision: 1 };
  history.reservation = { sku: 'SK-12', qty: 1, state: 'consumed', proposedBy: 'seed-field', proposedAt: yesterday, proposedRevision: 1, reservedRevision: 1 };
  history.review = { state: 'approved', by: 'seed-supervisor', at: yesterday, revision: 1 };
  return { orders: [first, second, history], inventory };
}
