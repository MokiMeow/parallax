export type Role = 'field' | 'checker' | 'stores' | 'supervisor';
export type Source = 'speech' | 'camera' | 'speech+camera' | 'scan';
export interface Actor { role: Role; userId: string; displayName: string; sessionId?: string; via: 'live' | 'web' | 'enterprise' | 'system' | 'demo' }
export interface Observation { asset: string; source: Source; at: string; revision: number; by: string }
export interface Note { kind: 'progress' | 'exception'; text: string; at: string; by: string; revision: number }
export interface Evidence { uri: string; at: string; revision: number; by: string }
export interface PartTag extends Evidence { read: string; matches: boolean }
export type ReservationState = 'proposed' | 'reserved' | 'held_for_review' | 'consumed' | 'released';
export interface Reservation {
  sku: string; qty: 1; state: ReservationState; proposedBy: string; proposedAt: string; proposedRevision: number;
  readback?: { sku: string; by: string; at: string; matched: boolean; revision: number };
  reservedBy?: string; reservedAt?: string; reservedRevision?: number;
}
export type HoldCode = 'ASSET_MISMATCH' | 'TAG_UNCLEAR' | 'NO_STOCK' | 'EVIDENCE_MISSING' | 'PART_TAG_MISMATCH' | 'ASSET_CHANGED_AFTER_RESERVATION' | 'RETURNED_BY_SUPERVISOR' | 'WORKER_HOLD';
export interface Hold {
  code: HoldCode; message: string; nextStep: string; by: string; at: string; revision: number; role?: Role;
  originalObservationsMatched?: boolean; expectedAssetAtHold?: string;
}
export interface AuditEvent {
  seq: number; at: string; actor: Actor; command: string; args: Record<string, unknown>; ok: boolean; code: string; message: string;
  revisionBefore: number; revisionAfter: number; idempotencyKey: string;
  timing?: { speechEndMs?: number; toolCallMs?: number; latencyMs?: number };
  holdChanges?: { added: HoldCode[]; cleared: HoldCode[]; falseCleared: number };
}
export interface WorkOrder {
  id: string; title: string; site: string; task: string; expectedAsset: string; approvedSku: string; revision: number;
  observations: { field?: Observation; checker?: Observation }; confirmations: { field?: number; checker?: number };
  reservation?: Reservation; notes: Note[]; evidence: { completionPhoto?: Evidence; partTag?: PartTag }; holds: Hold[];
  review?: { state: 'pending' | 'approved' | 'returned'; by?: string; at: string; reason?: string; revision: number };
  closure?: { receiptId: string; by: string; at: string; revision: number }; audit: AuditEvent[];
}
export interface InventoryItem { sku: string; name: string; fits: string[]; onHand: number; reserved: number }
export type Inventory = Record<string, InventoryItem>;
export interface State { order: WorkOrder; inventory: Inventory }
export interface Context { actor: Actor; now: string; idempotencyKey: string; expectedRevision: number; timing?: AuditEvent['timing'] }
export interface Result { ok: boolean; code: string; message: string; say: string; missing?: string[]; receiptId?: string }
export interface Applied extends State { result: Result }
export type Command =
  | { command: 'observe'; args: { asset: string; source: Source } }
  | { command: 'confirm'; args: { asset: string } }
  | { command: 'hold'; args: { reason: string } }
  | { command: 'resume'; args: Record<string, never> }
  | { command: 'propose_spare' | 'stores_readback'; args: { sku: string } }
  | { command: 'stores_confirm' | 'reaffirm_reservation' | 'submit_for_review' | 'approve_closure'; args: Record<string, never> }
  | { command: 'release_reservation' | 'return_job'; args: { reason: string } }
  | { command: 'record_progress'; args: { text: string; kind: 'progress' | 'exception' } }
  | { command: 'attach_evidence'; args: { kind: 'completion_photo' | 'part_tag'; uri: string; read?: string } }
  | { command: 'change_expected_asset'; args: { asset: string; reason: string } }
  /** Relay audit when an independent voice or camera ID disagrees with the proposal. No operational state change. */
  | { command: 'voice_check'; args: { tool: string; proposed: string; heard: string[]; source?: 'voice' | 'camera' } };
export type CommandName = Command['command'];
