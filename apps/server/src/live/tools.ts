import { Type, type FunctionDeclaration } from '@google/genai';
import type { CommandName, Role } from '@parallax/core';

// Tool names are worded for the model; each maps 1:1 to a deterministic command. The model never supplies
// the order id, revision, role or idempotency key: the relay adds those from the session.

const str = (description: string) => ({ type: Type.STRING, description });

export const RECALL_TOOL: FunctionDeclaration = {
  name: 'recall_conversation',
  description: 'Read-only. Look up what was actually said on this work order earlier (by the field technician, checker or stores clerk, or by you). Use it when asked "what did X say". Returns verbatim utterances with time and speaker. Quote them exactly; never paraphrase or reconstruct IDs from memory.',
  parameters: { type: Type.OBJECT, properties: {
    who: { type: Type.STRING, enum: ['field', 'checker', 'stores', 'any'], description: 'Whose words; default any' },
    about: str('Word or ID to match in the text, e.g. tag or B-12; omit for everything'),
    last: { type: Type.NUMBER, description: 'How many recent matches to return (default 10, max 50)' },
  } },
};

export const ASK_RECORD_TOOL: FunctionDeclaration = {
  name: 'ask_record',
  description: 'Read-only. Look across ALL work orders, not only this one, when someone asks what the last shift left: why an order is on hold, who reserved a part, what someone said. Returns per order the status, open holds with next step, reservation state, the last 5 audit lines and matching transcript quotes. Answer only from the result; say IDs digit by digit; never guess.',
  parameters: { type: Type.OBJECT, properties: {
    question: str('The question or the words to look for, e.g. tag or Anjali'),
    order: str('Optional order id such as WO-1043 to look at one order only'),
  } },
};

export const WORKER_TOOLS: FunctionDeclaration[] = [
  {
    name: 'report_observation',
    description: 'Report the asset tag the worker says or shows they are standing at, exactly as said or read (format like B-12). Report it even if it differs from the work order. Never change it to the expected asset.',
    parameters: { type: Type.OBJECT, properties: { asset_tag: str('Exact tag, e.g. B-21'), seen_on_camera: { type: Type.BOOLEAN, description: 'True if you can read this tag in the camera frame' } }, required: ['asset_tag', 'seen_on_camera'] },
  },
  {
    name: 'confirm_asset',
    description: 'The worker explicitly confirms the asset they are at is the right one for this job (e.g. "haan, B-12 confirm"). Only call after an explicit confirmation.',
    parameters: { type: Type.OBJECT, properties: { asset_tag: str('Tag the worker confirms') }, required: ['asset_tag'] },
  },
  {
    name: 'request_spare',
    description: 'The worker asks stores for a spare part. Pass the exact SKU they said (format SK-12). Never substitute a different SKU.',
    parameters: { type: Type.OBJECT, properties: { sku: str('Exact SKU spoken, e.g. SK-21') }, required: ['sku'] },
  },
  {
    name: 'record_progress',
    description: 'Record a progress update or an exception the worker reports by voice (e.g. "seal removed", "flange bolt seized").',
    parameters: { type: Type.OBJECT, properties: { text: str('Short note in English'), is_exception: { type: Type.BOOLEAN, description: 'True if this blocks the work' } }, required: ['text', 'is_exception'] },
  },
  {
    name: 'capture_evidence',
    description: 'Capture the current camera frame as evidence. kind=part_tag when the worker shows the installed part tag (also pass the text you read on it); kind=completion_photo when they show the finished work.',
    parameters: { type: Type.OBJECT, properties: { kind: { type: Type.STRING, enum: ['part_tag', 'completion_photo'] }, part_tag_read: str('SKU read on the part tag, e.g. SK-12; empty for completion_photo') }, required: ['kind'] },
  },
  { name: 'submit_for_review', description: 'The worker says the job is done and asks to send it to the supervisor.', parameters: { type: Type.OBJECT, properties: {} } },
  { name: 'hold_job', description: 'The worker asks to stop or keep the job open (e.g. "ruko", "hold karo").', parameters: { type: Type.OBJECT, properties: { reason: str('Why, in English') }, required: ['reason'] } },
  { name: 'resume_job', description: 'The worker who asked for a hold says to continue.', parameters: { type: Type.OBJECT, properties: {} } },
  RECALL_TOOL,
  ASK_RECORD_TOOL,
];

export const STORES_TOOLS: FunctionDeclaration[] = [
  {
    name: 'read_back_sku',
    description: 'The stores clerk reads the SKU aloud. Pass EXACTLY what they said, digit by digit, even if it differs from the request. Never correct it.',
    parameters: { type: Type.OBJECT, properties: { sku: str('SKU exactly as spoken, e.g. SK-21') }, required: ['sku'] },
  },
  { name: 'confirm_reservation', description: 'The clerk explicitly says to reserve / issue the kit after a matching readback.', parameters: { type: Type.OBJECT, properties: {} } },
  { name: 'reaffirm_reservation', description: 'After an asset change was re-verified, the clerk confirms the existing kit still applies.', parameters: { type: Type.OBJECT, properties: {} } },
  { name: 'release_reservation', description: 'The clerk cancels the reservation and returns the kit to stock.', parameters: { type: Type.OBJECT, properties: { reason: str('Why') }, required: ['reason'] } },
  { name: 'hold_job', description: 'The clerk asks to hold the job.', parameters: { type: Type.OBJECT, properties: { reason: str('Why') }, required: ['reason'] } },
  RECALL_TOOL,
  ASK_RECORD_TOOL,
];

export const toolsFor = (role: Role): FunctionDeclaration[] => (role === 'stores' ? STORES_TOOLS : WORKER_TOOLS);

export interface Mapped { command: CommandName; args: Record<string, unknown>; check?: { value: string; kind: 'SK' | 'asset' }; needsFrame?: 'part_tag' | 'completion_photo' }

const s = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase().replace(/\s+/g, '').replace(/^([A-Z]+)(\d)/, '$1-$2') : '');

export function mapTool(name: string, args: Record<string, unknown>): Mapped | undefined {
  switch (name) {
    case 'report_observation': { const a = s(args.asset_tag); return { command: 'observe', args: { asset: a, source: args.seen_on_camera ? 'speech+camera' : 'speech' }, check: { value: a, kind: 'asset' } }; }
    case 'confirm_asset': { const a = s(args.asset_tag); return { command: 'confirm', args: { asset: a }, check: { value: a, kind: 'asset' } }; }
    case 'request_spare': { const k = s(args.sku); return { command: 'propose_spare', args: { sku: k }, check: { value: k, kind: 'SK' } }; }
    case 'record_progress': return { command: 'record_progress', args: { text: String(args.text ?? '').slice(0, 500), kind: args.is_exception ? 'exception' : 'progress' } };
    case 'capture_evidence': {
      const kind = args.kind === 'completion_photo' ? 'completion_photo' : 'part_tag';
      return { command: 'attach_evidence', args: kind === 'part_tag' ? { kind, read: s(args.part_tag_read) } : { kind }, needsFrame: kind };
    }
    case 'submit_for_review': return { command: 'submit_for_review', args: {} };
    case 'hold_job': return { command: 'hold', args: { reason: String(args.reason ?? 'Hold requested').slice(0, 300) } };
    case 'resume_job': return { command: 'resume', args: {} };
    case 'read_back_sku': { const k = s(args.sku); return { command: 'stores_readback', args: { sku: k }, check: { value: k, kind: 'SK' } }; }
    case 'confirm_reservation': return { command: 'stores_confirm', args: {} };
    case 'reaffirm_reservation': return { command: 'reaffirm_reservation', args: {} };
    case 'release_reservation': return { command: 'release_reservation', args: { reason: String(args.reason ?? '').slice(0, 300) } };
    default: return undefined;
  }
}
