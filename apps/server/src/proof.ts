import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted.length ? sorted[Math.ceil(sorted.length * p) - 1]! : null;
  return { p50: at(0.5), p95: at(0.95), n: sorted.length };
}

export class LiveStats {
  private reply: number[] = [];
  private action: number[] = [];
  private heard = { agrees: 0, disagrees: 0, no_id: 0 };
  private camera = { agrees: 0, disagrees: 0 };
  private interruptions = 0;
  private sessions = 0;
  latency(kind: 'reply' | 'action', ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    const ring = kind === 'reply' ? this.reply : this.action;
    ring.push(ms); if (ring.length > 200) ring.shift();
  }
  hear(status: 'agrees' | 'disagrees' | 'no_id_heard'): void { this.heard[status === 'no_id_heard' ? 'no_id' : status]++; }
  see(status: 'agrees' | 'disagrees' | 'unreadable' | 'unavailable'): void { if (status === 'agrees' || status === 'disagrees') this.camera[status]++; }
  interrupt(): void { this.interruptions++; }
  session(): void { this.sessions++; }
  snapshot() {
    return { replyMs: percentiles(this.reply), actionMs: percentiles(this.action), heard: { ...this.heard }, camera: { ...this.camera }, interruptions: this.interruptions, sessions: this.sessions };
  }
}

interface Benchmark {
  summary: Record<string, { completed: number; correct_requests: number; p50_ms_correct: number; p95_ms_correct: number }>;
  results: { scenario: string; condition: string; matched: boolean; probe: boolean }[];
}
export function benchmarkProof() {
  const bytes = readFileSync(new URL('../../../docs/evidence/benchmark-2026-12-01.json', import.meta.url));
  const data = JSON.parse(bytes.toString('utf8')) as Benchmark;
  const conditions = Object.fromEntries(Object.entries(data.summary).map(([name, s]) => [name, { correct: s.correct_requests, total: s.completed, p50: s.p50_ms_correct, p95: s.p95_ms_correct }]));
  const scenarios = [...new Set(data.results.filter(r => !r.probe).map(r => r.scenario))].sort().map(scenario => ({
    scenario,
    conditions: Object.fromEntries(Object.keys(conditions).map(condition => {
      const rows = data.results.filter(r => !r.probe && r.scenario === scenario && r.condition === condition);
      return [condition, { correct: rows.filter(r => r.matched).length, total: rows.length }];
    })),
  }));
  return { conditions, scenarios, sha256: createHash('sha256').update(bytes).digest('hex') };
}
