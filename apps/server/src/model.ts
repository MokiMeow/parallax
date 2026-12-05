import { GoogleGenAI } from '@google/genai';
import type { LiveConfig } from './live/relay.js';

export type ModelClient = Pick<GoogleGenAI, 'models'>;
/** location overrides config.location: on Vertex the Live model and the Flash/TTS models are served from different locations. */
export function createModelClient(config: LiveConfig, location = config.location): GoogleGenAI | undefined {
  if (config.backend === 'vertex') return new GoogleGenAI({ vertexai: true, project: config.project, location });
  if (config.backend === 'apikey') return new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { apiVersion: 'v1beta' } });
  return undefined;
}

/** Primary model first, then the fallbacks (comma list in MODEL_FALLBACKS, default gemini-3.5-flash), without duplicates. */
export function modelChain(primary: string, fallbacks = process.env.MODEL_FALLBACKS ?? 'gemini-3.5-flash'): string[] {
  return [...new Set([primary, ...fallbacks.split(',').map(m => m.trim()).filter(Boolean)])];
}
const overloaded = (e: unknown) => /\b(503|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand/i.test(String((e as Error)?.message ?? e));

/** Try each model in order; move on only when a model is overloaded or out of quota. Reports which model answered. */
export async function firstAvailable<T>(models: string[], call: (model: string) => Promise<T>): Promise<{ value: T; model: string }> {
  let last: unknown;
  for (const model of models) {
    try { return { value: await call(model), model }; } catch (e) { last = e; if (!overloaded(e)) throw e; }
  }
  throw last;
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
