import { randomUUID } from 'node:crypto';
import { Storage } from '@google-cloud/storage';
export interface EvidenceLocation { uri: string; url: string }
export interface EvidenceStore {
  put(orderId: string, bytes: Buffer, now: number): Promise<EvidenceLocation>;
  get(id: string): Promise<Buffer | undefined>;
}
export const MAX_EVIDENCE_BYTES = 1_500_000;
export class MemoryEvidenceStore implements EvidenceStore {
  private images = new Map<string, Buffer>();
  async put(_orderId: string, bytes: Buffer): Promise<EvidenceLocation> {
    const id = randomUUID(); this.images.set(id, Buffer.from(bytes));
    return { uri: `/api/evidence/${id}`, url: `/api/evidence/${id}` };
  }
  async get(id: string): Promise<Buffer | undefined> { const bytes = this.images.get(id); return bytes && Buffer.from(bytes); }
}
export class CloudEvidenceStore implements EvidenceStore {
  constructor(private readonly bucket: string, private readonly storage = new Storage()) {}
  async put(orderId: string, bytes: Buffer, now: number): Promise<EvidenceLocation> {
    const name = `evidence/${orderId}/${randomUUID()}.jpg`;
    const file = this.storage.bucket(this.bucket).file(name);
    await file.save(bytes, { resumable: false, contentType: 'image/jpeg' });
    const [url] = await file.getSignedUrl({ version: 'v4', action: 'read', expires: now + 15 * 60 * 1000 });
    return { uri: `gs://${this.bucket}/${name}`, url };
  }
  async get(_id: string): Promise<undefined> { return undefined; }
}
