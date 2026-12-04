import { createHash, randomUUID } from 'node:crypto';
import type { Firestore } from '@google-cloud/firestore';
import { Storage } from '@google-cloud/storage';
export interface EvidenceRecord { orderId: string; uri: string; id: string; createdAt: string }
export interface EvidenceIndex {
  record(value: EvidenceRecord): Promise<void>;
  find(uri: string): Promise<EvidenceRecord | undefined>;
}
export class MemoryEvidenceIndex implements EvidenceIndex {
  private records = new Map<string, EvidenceRecord>();
  async record(value: EvidenceRecord): Promise<void> { this.records.set(value.uri, { ...value }); }
  async find(uri: string): Promise<EvidenceRecord | undefined> { const value = this.records.get(uri); return value && { ...value }; }
}
export class FirestoreEvidenceIndex implements EvidenceIndex {
  constructor(private readonly db: Firestore) {}
  private ref(uri: string) { return this.db.collection('evidence').doc(createHash('sha256').update(uri).digest('hex')); }
  async record(value: EvidenceRecord): Promise<void> { await this.ref(value.uri).set(value); }
  async find(uri: string): Promise<EvidenceRecord | undefined> {
    const snap = await this.ref(uri).get(); return snap.exists ? snap.data() as EvidenceRecord : undefined;
  }
}
export interface EvidenceLocation { uri: string; url: string }
export interface EvidenceStore {
  put(orderId: string, bytes: Buffer, now: number): Promise<EvidenceLocation>;
  get(id: string): Promise<Buffer | undefined>;
  owns(orderId: string, uri: string): Promise<boolean>;
  readUrl(orderId: string, uri: string, now: number): Promise<string | undefined>;
}
export const MAX_EVIDENCE_BYTES = 1_500_000;
export class MemoryEvidenceStore implements EvidenceStore {
  private images = new Map<string, Buffer>();
  constructor(private readonly index: EvidenceIndex = new MemoryEvidenceIndex()) {}
  async put(orderId: string, bytes: Buffer, now: number): Promise<EvidenceLocation> {
    const id = randomUUID(); this.images.set(id, Buffer.from(bytes));
    const uri = `/api/evidence/${id}`;
    await this.index.record({ orderId, uri, id, createdAt: new Date(now).toISOString() });
    return { uri, url: uri };
  }
  async get(id: string): Promise<Buffer | undefined> { const bytes = this.images.get(id); return bytes && Buffer.from(bytes); }
  async owns(orderId: string, uri: string): Promise<boolean> {
    const record = await this.index.find(uri);
    return record?.orderId === orderId && record.uri === uri && this.images.has(record.id);
  }
  async readUrl(orderId: string, uri: string, _now: number): Promise<string | undefined> { return await this.owns(orderId, uri) ? uri : undefined; }
}
export class CloudEvidenceStore implements EvidenceStore {
  constructor(private readonly bucket: string, private readonly storage = new Storage(), private readonly index: EvidenceIndex = new MemoryEvidenceIndex()) {}
  async put(orderId: string, bytes: Buffer, now: number): Promise<EvidenceLocation> {
    const id = randomUUID(); const name = `evidence/${orderId}/${id}.jpg`;
    const file = this.storage.bucket(this.bucket).file(name);
    await file.save(bytes, { resumable: false, contentType: 'image/jpeg' });
    const uri = `gs://${this.bucket}/${name}`;
    await this.index.record({ orderId, uri, id, createdAt: new Date(now).toISOString() });
    const [url] = await file.getSignedUrl({ version: 'v4', action: 'read', expires: now + 15 * 60 * 1000 });
    return { uri, url };
  }
  async get(_id: string): Promise<undefined> { return undefined; }
  async owns(orderId: string, uri: string): Promise<boolean> {
    const record = await this.index.find(uri);
    return record?.orderId === orderId && record.uri === uri && uri === `gs://${this.bucket}/evidence/${orderId}/${record.id}.jpg`;
  }
  async readUrl(orderId: string, uri: string, now: number): Promise<string | undefined> {
    if (!await this.owns(orderId, uri)) return undefined;
    const [url] = await this.storage.bucket(this.bucket).file(uri.slice(`gs://${this.bucket}/`.length)).getSignedUrl({ version: 'v4', action: 'read', expires: now + 15 * 60 * 1000 });
    return url;
  }
}
