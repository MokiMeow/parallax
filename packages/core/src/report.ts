import type { AuditEvent, Role, WorkOrder } from './types.js';

export interface RuleInfo { code: string; meaning: string }
export interface BlockedItem {
  orderId: string; orderTitle: string; seq: number; at: string; revision: number;
  actor: AuditEvent['actor']; command: string; args: Record<string, unknown>;
  code: string; message: string; rule: RuleInfo;
  /** Plain description of what the command would have written if it had been accepted. */
  wouldHave: string;
  /** The hold this block raised, if any. */
  holdsAdded: string[];
  resolution?: { kind: 'hold_cleared' | 'retried'; code?: string; event: AuditEvent };
}
export interface MistakesReport {
  total: number; resolved: number;
  byCode: Record<string, number>; byRole: Record<string, number>;
  items: BlockedItem[];
}

export const RULE_MEANING: Record<string, string> = {
  ASSET_MISMATCH: 'The two people did not read the asset the order expects.',
  HEARD_MISMATCH: 'The ID Gemini sent is not what the person said.',
  CAMERA_MISMATCH: 'The camera read a different tag than the one proposed.',
  TAG_UNCLEAR: 'The asset tag is not one we know, or could not be read.',
  NOT_VERIFIED: 'Both people must confirm the current revision first.',
  STALE_REVISION: 'The order changed after the caller last looked.',
  WRONG_SPARE: 'This is not the approved kit for the asset.',
  UNKNOWN_SPARE: 'No such spare in the catalogue.',
  NO_STOCK: 'Nothing free on the shelf.',
  READBACK_MISMATCH: 'Stores read back a different SKU than the one proposed.',
  RESERVATION_EXISTS: 'One kit is already held for this order.',
  RESERVATION_REQUIRED: 'No kit was reserved at the current revision.',
  ASSET_CHANGED_AFTER_RESERVATION: 'The asset changed after the kit was held.',
  INVENTORY_INVALID: 'Reserved stock counts do not add up.',
  EVIDENCE_MISSING: 'The part tag or completion photo is missing.',
  EVIDENCE_UNKNOWN: 'The photo was not uploaded for this order.',
  PART_TAG_MISMATCH: 'The installed part is not the reserved kit.',
  REVIEW_REQUIRED: 'No review is waiting for this action.',
  RETURNED_BY_SUPERVISOR: 'The supervisor sent the job back.',
  CLOSURE_BLOCKED: 'A closure check failed, so the order stays open.',
  ORDER_CLOSED: 'Nothing changes after an order is closed.',
  NOT_AUTHORIZED: 'This role may not perform that action.',
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Plain-words description of what the command would have written. Derived only from the command, its args and the order. */
export function wouldHaveText(e: AuditEvent, order: Pick<WorkOrder, 'expectedAsset'>): string {
  const a = e.args as Record<string, unknown>;
  const pump = order.expectedAsset;
  switch (e.command) {
    case 'propose_spare': return `${str(a.sku)} kit requested for pump ${pump}.`;
    case 'stores_readback': return `Stores read back ${str(a.sku)} against the proposed kit.`;
    case 'stores_confirm': return 'One kit reserved for this order.';
    case 'reaffirm_reservation': return 'The held kit reserved again for the new revision.';
    case 'release_reservation': return 'The reserved kit released back to stock.';
    case 'observe': return `${e.actor.role === 'checker' ? 'Checker' : 'Field'} reading recorded as ${str(a.asset)}.`;
    case 'confirm': return `${str(a.asset)} confirmed as the asset by ${e.actor.displayName}.`;
    case 'attach_evidence': return a.kind === 'part_tag' ? `Part tag read ${str(a.read) || 'blank'} attached as evidence.` : 'Completion photo attached as evidence.';
    case 'submit_for_review': return 'Job sent to the supervisor for review.';
    case 'approve_closure': return 'Order closed and the kit consumed from stock.';
    case 'return_job': return 'Job returned to the workers.';
    case 'change_expected_asset': return `Order changed to expect ${str(a.asset)}.`;
    case 'record_progress': return `${str(a.kind) === 'exception' ? 'Exception' : 'Progress'} note written: ${str(a.text)}`;
    case 'hold': return 'Job placed on hold.';
    case 'resume': return 'Hold cleared.';
    case 'voice_check': {
      const heard = Array.isArray(a.heard) ? a.heard.map(String).join(' > ') : '';
      return `${str(a.tool).replaceAll('_', ' ')} would have written ${str(a.proposed)}, but ${a.source === 'camera' ? 'the camera read' : 'the person said'} ${heard || 'something else'}.`;
    }
    default: return `${e.command.replaceAll('_', ' ')} would have been applied.`;
  }
}

/** Every blocked command across the given orders, newest first, with the rule that stopped it and how it was resolved. */
export function mistakesStopped(orders: WorkOrder[]): MistakesReport {
  const items: BlockedItem[] = [];
  for (const order of orders) {
    for (const e of order.audit) {
      if (e.ok) continue;
      const added = e.holdChanges?.added ?? [];
      let resolution: BlockedItem['resolution'];
      const later = order.audit.filter(x => x.seq > e.seq);
      for (const code of added) {
        const hit = later.find(x => x.holdChanges?.cleared.includes(code));
        if (hit) { resolution = { kind: 'hold_cleared', code, event: hit }; break; }
      }
      if (!resolution && !added.length) {
        const hit = later.find(x => x.ok && x.code === 'OK' && x.command === e.command);
        if (hit) resolution = { kind: 'retried', event: hit };
      }
      items.push({
        orderId: order.id, orderTitle: order.title, seq: e.seq, at: e.at, revision: e.revisionBefore,
        actor: e.actor, command: e.command, args: e.args, code: e.code, message: e.message,
        rule: { code: e.code, meaning: RULE_MEANING[e.code] ?? e.message },
        wouldHave: wouldHaveText(e, order), holdsAdded: added, ...(resolution ? { resolution } : {}),
      });
    }
  }
  items.sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
  const byCode: Record<string, number> = {}; const byRole: Record<string, number> = {};
  for (const i of items) { byCode[i.code] = (byCode[i.code] ?? 0) + 1; byRole[i.actor.role as Role] = (byRole[i.actor.role as Role] ?? 0) + 1; }
  return { total: items.length, resolved: items.filter(i => i.resolution).length, byCode, byRole, items };
}
