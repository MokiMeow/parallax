import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { ASSETS } from './seed.js';
import type { Applied, Command, CommandName, Context, HoldCode, Result, Role, State, WorkOrder } from './types.js';

const workers: Role[] = ['field', 'checker'];
const allowed: Record<CommandName, Role[]> = {
  observe: workers, confirm: workers, hold: [...workers, 'stores'], resume: [...workers, 'stores'],
  propose_spare: workers, stores_readback: ['stores'], stores_confirm: ['stores'], reaffirm_reservation: ['stores'],
  release_reservation: ['stores', 'supervisor'], record_progress: workers, attach_evidence: workers,
  submit_for_review: workers, return_job: ['supervisor'], approve_closure: ['supervisor'], change_expected_asset: ['supervisor'],
  voice_check: [...workers, 'stores'],
};
export function isVerified(order: WorkOrder): boolean {
  return order.confirmations.field === order.revision && order.confirmations.checker === order.revision;
}
export function statusOf(order: WorkOrder): 'closed' | 'on_hold' | 'awaiting_review' | 'in_progress' | 'awaiting_stores' | 'verified' | 'verifying' {
  if (order.closure) return 'closed';
  if (order.holds.length) return 'on_hold';
  if (order.review?.state === 'pending') return 'awaiting_review';
  if (order.reservation?.state === 'reserved') return 'in_progress';
  if (order.reservation?.state === 'proposed') return 'awaiting_stores';
  return isVerified(order) ? 'verified' : 'verifying';
}
export function closureMissing(order: WorkOrder): string[] {
  const missing: string[] = [];
  if (!isVerified(order)) missing.push('confirmations');
  if (order.observations.field?.asset !== order.expectedAsset || order.observations.checker?.asset !== order.expectedAsset) missing.push('asset_observations');
  if (order.reservation?.state !== 'reserved' || order.reservation.reservedRevision !== order.revision) missing.push('reservation');
  if (order.evidence.completionPhoto?.revision !== order.revision) missing.push('completion_photo');
  const tag = order.evidence.partTag;
  if (!tag?.matches || tag.read !== order.reservation?.sku || tag.revision !== order.revision) missing.push('part_tag');
  return missing;
}

export function apply(state: State, cmd: Command, ctx: Context): Applied {
  const order = structuredClone(state.order);
  const inventory = structuredClone(state.inventory);
  const before = state.order;
  const { actor, now } = ctx;
  const role = actor.role;
  const worker = role === 'field' || role === 'checker' ? role : undefined;
  const clear = (code: HoldCode, scoped = false) => { order.holds = order.holds.filter(h => h.code !== code || (scoped && h.role !== role)); };
  const hold = (code: HoldCode, message: string, nextStep: string, scoped = false) => {
    const previous = order.holds.find(h => h.code === code && (!scoped || h.role === role));
    if (code === 'WORKER_HOLD' && previous) message = `${previous.message}; ${message}`;
    clear(code, scoped);
    order.holds.push({ code, message, nextStep, by: actor.userId, at: now, revision: order.revision, role,
      originalObservationsMatched: previous?.originalObservationsMatched ?? (order.observations.field?.asset === order.expectedAsset && order.observations.checker?.asset === order.expectedAsset),
      expectedAssetAtHold: previous?.expectedAssetAtHold ?? order.expectedAsset });
  };
  const mismatch = () => {
    const values = Object.values(order.observations);
    if (values.some(o => o.asset !== order.expectedAsset)) hold('ASSET_MISMATCH', 'Observed asset differs from the work order.', 'Both workers must read the expected asset tag.');
    else if (order.observations.field && order.observations.checker) clear('ASSET_MISMATCH');
  };
  const revise = () => {
    order.revision++;
    order.confirmations = {};
    order.evidence = {};
    delete order.review;
    clear('EVIDENCE_MISSING'); clear('PART_TAG_MISMATCH'); clear('RETURNED_BY_SUPERVISOR');
    if (order.reservation?.state === 'reserved') {
      order.reservation.state = 'held_for_review';
      hold('ASSET_CHANGED_AFTER_RESERVATION', 'Asset changed after the kit was reserved.', 'Verify the asset, then ask stores to reaffirm or release the kit.');
    }
  };
  const result = (ok: boolean, code: string, message: string, say = message, missing?: string[]): Result => ({ ok, code, message, say, ...(missing ? { missing } : {}) });
  /** message is the audit and screen text; say is what Gemini tells the person, in plain words. */
  const ok = (message: string, code = 'OK', say = message) => result(true, code, message, say);
  const fail = (code: string, message: string, say = message, missing?: string[]) => result(false, code, message, say, missing);
  function run(): Result {
    if (cmd.command === 'voice_check') return cmd.args.source === 'camera'
      ? fail('CAMERA_MISMATCH', `Camera ${cmd.args.heard.join(' > ')} differs from proposed ${cmd.args.proposed}. Nothing attached.`, 'Hold the part tag steady and read the ID again.')
      : fail('HEARD_MISMATCH', `Spoken ${cmd.args.heard.join(' > ')} differs from proposed ${cmd.args.proposed}. Nothing written.`, 'Please say the ID once more, clearly.');
    const closedApproval = Boolean(order.closure && cmd.command === 'approve_closure');
    if (ctx.expectedRevision !== order.revision && cmd.command !== 'observe' && cmd.command !== 'hold' && !closedApproval) return fail('STALE_REVISION', `Order is now revision ${order.revision}.`, 'The asset record changed. Re-check the tag and confirm the current revision.');
    if (!allowed[cmd.command].includes(role)) return fail('NOT_AUTHORIZED', 'This role cannot perform that command.');
    if (order.closure) return cmd.command === 'approve_closure'
      ? { ...ok(`Closed with receipt ${order.closure.receiptId}.`, 'DUPLICATE'), receiptId: order.closure.receiptId }
      : fail('ORDER_CLOSED', 'This order is closed.');
    const reservation = order.reservation;
    switch (cmd.command) {
      case 'observe': {
        if (!ASSETS.some(a => a === cmd.args.asset)) {
          hold('TAG_UNCLEAR', 'The asset tag is not in the catalogue.', 'Hold the tag steady in view or scan it.', true);
          return fail('TAG_UNCLEAR', 'Unknown asset tag.', 'Ask them to hold the tag steady in view or scan it.');
        }
        clear('TAG_UNCLEAR', true);
        if (worker && order.observations[worker]?.asset === cmd.args.asset) return ok('This asset observation is already recorded.', 'DUPLICATE', `Already noted, you are at ${cmd.args.asset}.`);
        revise();
        if (worker) order.observations[worker] = { ...cmd.args, at: now, revision: order.revision, by: actor.userId };
        mismatch();
        const other = worker === 'field' ? 'checker' : 'field technician';
        const theirs = worker ? order.observations[worker === 'field' ? 'checker' : 'field']?.asset : undefined;
        const careful = cmd.args.asset !== order.expectedAsset ? ` Careful: this job is for ${order.expectedAsset}, not ${cmd.args.asset}.` : '';
        return ok('Asset observation recorded. Both workers must confirm this revision.', 'OK', (careful + ' ' + (
          !theirs ? `Noted, ${cmd.args.asset}. Now the ${other} reads the tag too, then you both confirm.`
            : theirs === cmd.args.asset ? `Noted, ${cmd.args.asset}. The ${other} saw the same, so you can both confirm now.`
              : `Noted, ${cmd.args.asset}. But the ${other} read ${theirs}, so the job is on hold until you agree.`)).trim());
      }
      case 'confirm':
        if (order.observations.field?.asset !== order.expectedAsset || order.observations.checker?.asset !== order.expectedAsset || cmd.args.asset !== order.expectedAsset) {
          const f = order.observations.field?.asset, c = order.observations.checker?.asset;
          return fail('ASSET_MISMATCH', 'Both observations must match the expected asset.',
            !f || !c ? `Not yet. The ${!f ? 'field technician' : 'checker'} has not read the tag. Once they do, confirm again.`
              : f !== c ? `Can't confirm yet. One of you read ${f}, the other ${c}. Check the tag together first.`
                : `Can't confirm. You both read ${f}, but this order is for ${order.expectedAsset}. Check you are at the right machine.`);
        }
        if (worker && order.confirmations[worker] === order.revision) return ok('Already confirmed at this revision.', 'DUPLICATE', 'You already confirmed this one.');
        if (worker) order.confirmations[worker] = order.revision;
        return ok('Asset confirmed at the current revision.', 'OK', 'Confirmed, thanks.');
      case 'hold':
        hold('WORKER_HOLD', cmd.args.reason, 'The role that raised this hold must resume the job.', true);
        return ok('Job held for clarification.', 'OK', 'Okay, the job is stopped. It stays on hold until you say carry on.');
      case 'resume':
        clear('WORKER_HOLD', true);
        return ok('Your worker hold is cleared.', 'OK', 'Hold lifted, you can carry on.');
      case 'propose_spare': {
        if (!isVerified(order)) return fail('NOT_VERIFIED', 'Both workers must confirm the current revision.', 'Not yet. You and the other worker both need to confirm the tag first.');
        const item = Object.hasOwn(inventory, cmd.args.sku) ? inventory[cmd.args.sku] : undefined;
        if (!item) return fail('UNKNOWN_SPARE', 'This spare is not in the catalogue.');
        if (!item.fits.includes(order.expectedAsset)) return fail('WRONG_SPARE', `Use ${order.approvedSku}, which fits ${order.expectedAsset}.`);
        if (reservation && !['released', 'consumed'].includes(reservation.state)) {
          if (reservation.sku === cmd.args.sku && ['proposed', 'reserved'].includes(reservation.state)) return ok(`Existing ${reservation.state} kit ${reservation.sku}.`, 'DUPLICATE');
          return fail('RESERVATION_EXISTS', 'An active reservation needs stores review or release.');
        }
        if (item.onHand - item.reserved < 1) {
          hold('NO_STOCK', `${item.sku} has no available stock.`, 'Stores must replenish stock before proposing the kit again.');
          return fail('NO_STOCK', 'The approved spare is out of stock.');
        }
        clear('NO_STOCK');
        order.reservation = { sku: item.sku, qty: 1, state: 'proposed', proposedBy: actor.userId, proposedAt: now, proposedRevision: order.revision };
        return ok(`Proposed ${item.sku}. Ask stores to read back the exact SKU.`);
      }
      case 'stores_readback':
        if (reservation?.state !== 'proposed') return fail('RESERVATION_REQUIRED', 'A proposed reservation is required.');
        reservation.readback = { sku: cmd.args.sku, by: actor.userId, at: now, matched: cmd.args.sku === reservation.sku, revision: order.revision };
        return reservation.readback.matched ? ok('Readback matched. Confirm to reserve the kit.') : fail('READBACK_MISMATCH', 'Readback does not match the proposed SKU.', 'Read the exact SKU on the screen again.');
      case 'stores_confirm': {
        if (reservation?.state === 'reserved') return ok('The kit is already reserved.', 'DUPLICATE');
        if (reservation?.state !== 'proposed') return fail('RESERVATION_REQUIRED', 'A proposed reservation is required.');
        if (!isVerified(order)) return fail('NOT_VERIFIED', 'Both workers must confirm the current revision.', 'Not yet. You and the other worker both need to confirm the tag first.');
        if (!reservation.readback?.matched || reservation.readback.revision !== order.revision) return fail('READBACK_MISMATCH', 'Stores must read back the exact SKU at the current revision.');
        const item = inventory[reservation.sku];
        if (!item || !item.fits.includes(order.expectedAsset)) return fail('WRONG_SPARE', `Use ${order.approvedSku}.`);
        if (item.onHand - item.reserved < 1) {
          hold('NO_STOCK', 'The approved spare has no available stock.', 'Replenish stock before confirming.');
          return fail('NO_STOCK', 'The approved spare is out of stock.');
        }
        clear('NO_STOCK');
        reservation.state = 'reserved'; reservation.reservedBy = actor.userId; reservation.reservedAt = now; reservation.reservedRevision = order.revision;
        item.reserved++;
        return ok('One kit reserved. Record the installed part tag and completion photo.');
      }
      case 'reaffirm_reservation':
        if (reservation?.state !== 'held_for_review') return fail('RESERVATION_REQUIRED', 'A held reservation is required.');
        if (!isVerified(order)) return fail('NOT_VERIFIED', 'Both workers must confirm the current revision.', 'Not yet. You and the other worker both need to confirm the tag first.');
        if (!inventory[reservation.sku]?.fits.includes(order.expectedAsset)) return fail('WRONG_SPARE', `Release this kit and propose ${order.approvedSku}.`);
        reservation.state = 'reserved'; reservation.reservedRevision = order.revision;
        clear('ASSET_CHANGED_AFTER_RESERVATION');
        return ok('Reservation reaffirmed for the current revision.');
      case 'release_reservation':
        if (!reservation || reservation.state === 'released') return ok('There is no active kit to release.', 'DUPLICATE');
        if (reservation.state === 'reserved' || reservation.state === 'held_for_review') {
          const item = inventory[reservation.sku];
          if (!item || item.reserved < 1) return fail('INVENTORY_INVALID', 'Reserved stock is inconsistent.');
          item.reserved--;
        }
        reservation.state = 'released'; order.evidence = {}; delete order.review;
        clear('ASSET_CHANGED_AFTER_RESERVATION'); clear('PART_TAG_MISMATCH');
        return ok('Reservation released.');
      case 'record_progress':
        order.notes.push({ ...cmd.args, at: now, by: actor.userId, revision: order.revision });
        if (cmd.args.kind === 'exception') hold('WORKER_HOLD', cmd.args.text, 'Resolve the exception and resume the job.', true);
        return ok('Progress recorded.');
      case 'attach_evidence': {
        if (reservation?.state !== 'reserved' || reservation.reservedRevision !== order.revision) return fail('RESERVATION_REQUIRED', 'Evidence requires a reservation at the current revision.');
        const evidence = { uri: cmd.args.uri, at: now, by: actor.userId, revision: order.revision };
        if (cmd.args.kind === 'completion_photo') order.evidence.completionPhoto = evidence;
        else {
          if (!cmd.args.read) return fail('EVIDENCE_MISSING', 'Read the installed part tag.');
          const matches = cmd.args.read === reservation.sku;
          order.evidence.partTag = { ...evidence, read: cmd.args.read, matches };
          if (!matches) hold('PART_TAG_MISMATCH', 'Installed part tag differs from the reserved SKU.', 'Check the installed kit and attach a matching tag.');
          else clear('PART_TAG_MISMATCH');
        }
        return ok('Evidence attached to the current revision.');
      }
      case 'submit_for_review': {
        const missing = closureMissing(order);
        if (order.holds.some(h => !['RETURNED_BY_SUPERVISOR', 'EVIDENCE_MISSING'].includes(h.code))) missing.push('holds');
        if (missing.length) {
          hold('EVIDENCE_MISSING', `Review needs: ${missing.join(', ')}.`, 'Complete the missing checks and submit again.');
          return fail('EVIDENCE_MISSING', 'The job is not ready for review.', 'Complete the missing checks before submitting.', missing);
        }
        clear('RETURNED_BY_SUPERVISOR'); clear('EVIDENCE_MISSING');
        order.review = { state: 'pending', at: now, revision: order.revision };
        return ok('Submitted for supervisor review.');
      }
      case 'return_job':
        if (order.review?.state !== 'pending') return fail('REVIEW_REQUIRED', 'A pending review is required.');
        order.review = { state: 'returned', by: actor.userId, at: now, reason: cmd.args.reason, revision: order.revision };
        hold('RETURNED_BY_SUPERVISOR', cmd.args.reason, 'Address the supervisor request and resubmit.');
        return ok('Job returned to the workers.');
      case 'approve_closure': {
        const missing = closureMissing(order);
        if (order.review?.state !== 'pending' || order.review.revision !== order.revision) missing.push('review');
        if (order.holds.length) missing.push('holds');
        const item = reservation && inventory[reservation.sku];
        if (!item || item.onHand < 1 || item.reserved < 1 || item.reserved > item.onHand || !item.fits.includes(order.expectedAsset)) missing.push('inventory');
        if (missing.length) return fail('CLOSURE_BLOCKED', 'Closure checks failed.', 'Resolve the missing checks before approving closure.', missing);
        const receiptId = `RC-${bytesToHex(sha256(utf8ToBytes(`${order.id}:${order.revision}:${actor.userId}`))).slice(0, 10)}`;
        order.closure = { receiptId, by: actor.userId, at: now, revision: order.revision };
        if (reservation && item) { reservation.state = 'consumed'; item.onHand--; item.reserved--; }
        order.review = { state: 'approved', by: actor.userId, at: now, revision: order.revision };
        return { ...ok(`Order closed. Receipt ${receiptId}.`), receiptId };
      }
      case 'change_expected_asset': {
        if (order.expectedAsset === cmd.args.asset) return ok('This asset is already expected.', 'DUPLICATE');
        const item = Object.values(inventory).find(i => i.fits.includes(cmd.args.asset));
        if (!ASSETS.some(a => a === cmd.args.asset) || !item) return fail('TAG_UNCLEAR', 'Choose a known asset with an approved spare.');
        if (order.expectedAsset !== cmd.args.asset) for (const active of order.holds) active.originalObservationsMatched = false;
        order.expectedAsset = cmd.args.asset; order.approvedSku = item.sku;
        revise(); mismatch();
        return ok('Expected asset corrected. Both workers must observe and confirm the tag.');
      }
    }
  }
  const outcome = run();
  const identity = (h: WorkOrder['holds'][number]) => `${h.code}:${h.code === 'TAG_UNCLEAR' || h.code === 'WORKER_HOLD' ? h.role ?? '' : ''}`;
  const added = order.holds.filter(h => !before.holds.some(b => identity(b) === identity(h))).map(h => h.code);
  const clearedHolds = before.holds.filter(h => !order.holds.some(b => identity(b) === identity(h)));
  const cleared = clearedHolds.map(h => h.code);
  const falseCleared = clearedHolds.filter(h => h.originalObservationsMatched && h.expectedAssetAtHold === order.expectedAsset).length;
  order.audit.push({ seq: order.audit.length + 1, at: now, actor: structuredClone(actor), command: cmd.command, args: structuredClone(cmd.args), ok: outcome.ok, code: outcome.code, message: outcome.message, revisionBefore: before.revision, revisionAfter: order.revision, idempotencyKey: ctx.idempotencyKey, ...(ctx.timing ? { timing: structuredClone(ctx.timing) } : {}), holdChanges: { added, cleared, falseCleared } });
  return { order, inventory, result: outcome };
}
