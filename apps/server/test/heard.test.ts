import { describe, expect, it } from 'vitest';
import { checkHeard, heardIds } from '../src/live/heard.js';
import { mapTool } from '../src/live/tools.js';

describe('second-ear ID extraction', () => {
  it.each([
    ['SK-21 chahiye', 'SK', ['SK-21']],
    ['S K two one please', 'SK', ['SK-21']],
    ['es kay twelve', 'SK', ['SK-12']],
    ['SK ikkis', 'SK', ['SK-21']],
    ['sk 12', 'SK', ['SK-12']],
    ['SK१२ दे दो', 'SK', ['SK-12']],
    ['Ruko, B-12 hai, B-21 nahi', 'asset', ['B-12', 'B-21']],
    ['bee one two', 'asset', ['B-12']],
    ['main B barah pe hoon', 'asset', ['B-12']],
    ['nothing useful here', 'SK', []],
  ])('%s -> %j', (text, kind, ids) => {
    expect(heardIds(text, kind as 'SK' | 'asset')).toEqual(ids);
  });
});

describe('checkHeard', () => {
  it('blocks the benchmark failure: SK-21 spoken, model proposes SK-12', () => {
    expect(checkHeard('SK-12', 'Mujhe SK-21 chahiye', 'SK').status).toBe('disagrees');
  });
  it('agrees when the spoken and proposed IDs match', () => {
    expect(checkHeard('SK-12', 'SK one two dena', 'SK').status).toBe('agrees');
  });
  it('skips an ID the speaker took back straight after saying it', () => {
    expect(checkHeard('B-12', 'Ruko, B-12 hai, B-21 nahi', 'asset').status).toBe('agrees');
    expect(checkHeard('B-21', 'Ruko, B-12 hai, B-21 nahi', 'asset').status).toBe('disagrees');
    expect(checkHeard('B-12', 'Ruko, B-21 nahi, B-12 hai', 'asset').status).toBe('agrees');
    expect(checkHeard('SK-12', 'SK-21 galat, SK-12 dena', 'SK').status).toBe('agrees');
  });
  it('treats the last ID in a self-correction as the meant one', () => {
    expect(checkHeard('B-12', 'B-21... nahi nahi, B-12', 'asset').status).toBe('agrees');
    expect(checkHeard('B-21', 'B-21... nahi nahi, B-12', 'asset').status).toBe('disagrees');
  });
  it('does not block when no ID was heard (camera-only or unclear transcript)', () => {
    expect(checkHeard('B-12', 'yeh wala', 'asset').status).toBe('no_id_heard');
  });
});

describe('tool mapping', () => {
  it('normalises IDs and never takes revision or role from the model', () => {
    const m = mapTool('request_spare', { sku: 'sk 12', revision: 99, role: 'supervisor' });
    expect(m).toEqual({ command: 'propose_spare', args: { sku: 'SK-12' }, check: { value: 'SK-12', kind: 'SK' } });
  });
  it('maps camera observations to speech+camera', () => {
    expect(mapTool('report_observation', { asset_tag: 'b-21', seen_on_camera: true })?.args).toEqual({ asset: 'B-21', source: 'speech+camera' });
  });
  it('rejects unknown tools', () => { expect(mapTool('approve_closure', {})).toBeUndefined(); });
});

import { audioToWav, pcmToWav } from '../src/handover.js';
describe('spoken stop language and handover audio', () => {
  it('passes a finished WAV through and wraps raw PCM once', () => {
    const wav = pcmToWav(Buffer.alloc(480));
    expect(audioToWav(wav)).toBe(wav);
    const wrapped = audioToWav(Buffer.alloc(480), 'audio/L16;codec=pcm;rate=16000');
    expect(wrapped.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wrapped.readUInt32LE(24)).toBe(16000);
    expect(wrapped.length).toBe(480 + 44);
  });
});

import { findStopWord } from '../src/live/stop.js';
describe('common mishearings of stop words', () => {
  it('treats "Rugo. Rugo." and "nilisi" as stops, not "rugo B-12"', () => {
    expect(findStopWord('Rugo. Rugo.', false)).toBe('rugo');
    expect(findStopWord('Nilisi.', true)).toBe('nilisi');
    expect(findStopWord('rugo B-12 hai', true)).toBeUndefined();
  });
});

import { languageRule, parseReply } from '../src/live/relay.js';
describe('reply language', () => {
  it('auto keeps English replies in English and a fixed choice translates', () => {
    expect(languageRule('auto')).toMatch(/in English, reply in plain English/);
    expect(languageRule('kn')).toMatch(/Always reply in Kannada/);
    expect(languageRule('te')).toMatch(/Always reply in Telugu/);
    expect(languageRule('kn')).toMatch(/never ಆಸ್ತಿ/);
  });
  it('rejects unknown values', () => {
    expect(parseReply('te')).toBe('te');
    expect(parseReply('fr')).toBe('auto');
    expect(parseReply(null)).toBe('auto');
  });
  it('treats Telugu stop words as a stop', () => {
    expect(findStopWord('Aapu aapu', false)).toBe('aapu');
    expect(findStopWord('ఆపు', true)).toBe('ఆపు');
  });
});
