import { GoogleGenAI } from '@google/genai';
import type { LiveConfig } from './live/relay.js';

export type ModelClient = Pick<GoogleGenAI, 'models'>;
export function createModelClient(config: LiveConfig): GoogleGenAI | undefined {
  if (config.backend === 'vertex') return new GoogleGenAI({ vertexai: true, project: config.project, location: config.location });
  if (config.backend === 'apikey') return new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { apiVersion: 'v1beta' } });
  return undefined;
}

/** Bound even an injected or unresponsive transport; abort the real SDK request too. */
export async function bounded<T>(call: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => call(controller.signal)),
      new Promise<undefined>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(undefined); }, ms); }),
    ]);
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}
