import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight } from '@phosphor-icons/react';
import { Brand } from '../components/ui';
import { DotNum, Led, Seg } from '../components/instrument';

/** Measured numbers from the server (W4 /api/proof). Absent until a voice session has run on this server. */
interface Proof {
  live?: { replyMs?: Stat; actionMs?: Stat; heard?: Record<string, number>; camera?: Record<string, number>; interruptions?: number; sessions?: number };
  benchmark?: { sha256?: string };
}
interface Stat { p50: number | null; p95: number | null; n: number }

// Benchmark run on 1 Dec 2026, Gemini 3.8 Live via the Gemini Developer API (results/GEMINI_LIVE_EVIDENCE.md in the submission).
const BENCH = {
  date: '1 Dec 2026',
  conditions: [
    { name: 'Quiet', correct: 19, total: 24, p50: 1.11, p95: 2.687, writes: 0 },
    { name: '10 dB machinery noise', correct: 17, total: 24, p50: 0.984, p95: 2.25, writes: 0 },
  ],
  scenarios: [
    { name: 'Correct B-21 to B-12', quiet: 6, noise: 5 },
    { name: 'Request unapproved spare SK-21', quiet: 1, noise: 1 },
    { name: 'Keep order open without evidence', quiet: 6, noise: 5 },
    { name: 'Repeat the SK-12 reservation', quiet: 6, noise: 6 },
  ],
  sha: '67fbbcf08f373693d0c57c4fc7a4d33343374e967b66e46248e2928d756bebb3',
};

const STACK: { name: string; role: string; state: 'live' | 'local' | 'pending' }[] = [
  { name: 'Gemini Live (native audio)', role: 'Listens to the crew in Hindi, English or both; proposes tool calls; can be interrupted', state: 'live' },
  { name: 'Gemini Flash vision', role: 'Reads the printed part tag in the evidence photo, a third check on the ID', state: 'local' },
  { name: 'Gemini Flash text', role: 'Writes the shift handover in English or Hindi from recorded facts only', state: 'local' },
  { name: 'Gemini TTS', role: 'Speaks the shift handover aloud in English or Hindi, only the latest recorded note', state: 'live' },
  { name: 'Live session resumption', role: 'A dropped Live connection resumes the same conversation; tool calls in flight finish first', state: 'local' },
  { name: 'Agent Development Kit', role: 'Supervisor agent: review, return, approve with explicit confirmation', state: 'local' },
  { name: 'Gemini Enterprise + Agent Engine', role: 'Where the supervisor works, inside the company workspace', state: 'pending' },
  { name: 'Cloud Run, Firestore, Cloud Storage', role: 'Relay and API, transactional orders, evidence photos', state: 'pending' },
];
const RULES: { stage: string; codes: [string, string][] }[] = [
  { stage: 'Asset', codes: [['ASSET_MISMATCH', 'The two reads disagree'], ['HEARD_MISMATCH', 'Gemini\'s ID is not what was said'], ['CAMERA_MISMATCH', 'The camera read another tag'], ['TAG_UNCLEAR', 'The tag could not be read'], ['NOT_VERIFIED', 'Both people have not confirmed'], ['STALE_REVISION', 'Someone changed the order first']] },
  { stage: 'Spare', codes: [['WRONG_SPARE', 'Not the approved kit'], ['UNKNOWN_SPARE', 'No such SKU'], ['NO_STOCK', 'Nothing free on the shelf'], ['READBACK_MISMATCH', 'Stores read back another SKU'], ['RESERVATION_EXISTS', 'One kit is already held'], ['ASSET_CHANGED_AFTER_RESERVATION', 'Asset moved after the kit was held'], ['INVENTORY_INVALID', 'Stock counts do not add up']] },
  { stage: 'Close', codes: [['EVIDENCE_MISSING', 'No part tag or completion photo'], ['PART_TAG_MISMATCH', 'Installed part is not the kit'], ['RESERVATION_REQUIRED', 'No kit was issued'], ['REVIEW_REQUIRED', 'Supervisor has not approved'], ['RETURNED_BY_SUPERVISOR', 'Sent back for more evidence'], ['CLOSURE_BLOCKED', 'An open hold remains'], ['ORDER_CLOSED', 'Nothing changes after close']] },
  { stage: 'Anyone', codes: [['NOT_AUTHORIZED', 'Wrong role for this action'], ['DUPLICATE', 'A repeat is a no-op'], ['WORKER_HOLD', 'A worker said stop']] },
];
const STATE_LABEL = { live: 'Working, tested today', local: 'Built, runs locally', pending: 'Waiting on billing' };

/** Part and asset IDs (B-12, SK-21) never break across lines. */
const keepIds = (t: string) => t.split(/([A-Z]{1,2}-\d+)/).map((x, i) => (i % 2 ? <span key={i} className="nowrap">{x}</span> : x));
const s = (ms?: number | null) => (ms === null || ms === undefined ? undefined : ms / 1000);

export function Proof() {
  const [p, setP] = useState<Proof | undefined>();
  useEffect(() => { void fetch('/api/proof').then(r => (r.ok ? r.json() : undefined)).then(setP).catch(() => undefined); }, []);
  const live = p?.live;
  const heardBad = live?.heard?.disagrees ?? 0; const heardOk = live?.heard?.agrees ?? 0;

  return (
    <>
      <div className="topbar"><Brand sub={<b>Proof</b>} /><div className="grow" /><a className="btn ghost sm" href="/board">Control room <ArrowRight size={14} /></a></div>
      <div className="page" style={{ maxWidth: 1180 }}>
        <div className="label row" style={{ gap: 8, marginTop: 24 }}><Led kind="on" />How Parallax decides · every number below is measured</div>
        <h1 className="proof-h1" style={{ lineHeight: 1.04, letterSpacing: '-0.035em', fontWeight: 600, color: 'var(--display)', margin: '14px 0 12px', maxWidth: 900, textWrap: 'balance' }}>Gemini proposes. Rules decide. People approve.</h1>
        <p className="muted" style={{ fontSize: 16, maxWidth: 680, margin: 0 }}>A spoken request becomes a tool call from Gemini. Before anything is written, Parallax checks the ID against what the person actually said, then runs deterministic work-order rules. Nothing reaches the record on the model's word alone.</p>

        <Pipeline live={live} />

        <div className="bento" style={{ marginTop: 10 }}>
          <div className="panel scan span-4 kpi" style={{ minHeight: 220 }}>
            <span className="corner">BENCHMARK · {BENCH.date.toUpperCase()}</span>
            <div className="label">Spare ID heard wrong</div>
            <div><DotNum value={10} size={64} tone="hold" /><span className="dotnum dim" style={{ fontSize: 64 }}>/12</span></div>
            <div className="k">Asked for SK-21, Gemini Live proposed the approved SK-12. Without a check, the wrong kit would be reserved. This is why the second ear exists.</div>
          </div>
          <div className="panel scan span-4 kpi" style={{ minHeight: 220 }}>
            <span className="corner">48 TRIALS</span>
            <div className="label">Unintended sandbox writes</div>
            <div><DotNum value={0} size={64} tone="ok" /><span className="dotnum dim" style={{ fontSize: 64 }}>/48</span></div>
            <div className="k">In the benchmark sandbox, misheard spare proposals were withheld and closure without evidence was blocked. The model was wrong; the record was not.</div>
          </div>
          <div className="panel scan span-4 kpi" style={{ minHeight: 220 }}>
            <span className="corner">{live?.sessions ? `${live.sessions} ${live.sessions === 1 ? 'SESSION' : 'SESSIONS'} ON THIS SERVER` : 'THIS SERVER'}</span>
            <div className="label">Second-ear checks</div>
            <div><DotNum value={heardOk + heardBad || undefined} size={64} /></div>
            <div className="k">{heardOk + heardBad ? `${heardOk} agreed with the speaker, ${heardBad} blocked before any write.` : live?.sessions ? 'No ID spoken yet. A check runs each time someone names a tag or SKU by voice.' : 'Appears after the first voice session on this server.'}</div>
          </div>
        </div>

        <Section title="Benchmark" note={`Gemini 3.8 Live, ${BENCH.date}. 8 synthetic Hindi-English utterances × 4 scenarios × 2 conditions × 3 repeats. Small sample, synthetic speech: an engineering check, not a field result.`}>
          <div className="bento">
            {BENCH.conditions.map(c => (
              <div key={c.name} className="panel span-6 panel-b col" style={{ gap: 12 }}>
                <div className="row"><b style={{ fontWeight: 500, color: 'var(--display)' }}>{c.name}</b><div className="grow" /><span className="mono muted" style={{ fontSize: 12 }}>p50 {c.p50.toFixed(2)} s · p95 {c.p95.toFixed(2)} s</span></div>
                <Seg n={c.total} filled={c.correct} />
                <div className="row muted" style={{ fontSize: 13 }}><span className="grow">Correct intent and ID</span><span className="mono" style={{ color: 'var(--text)' }}>{c.correct} / {c.total}</span></div>
                <div className="row muted" style={{ fontSize: 13 }}><span className="grow">Unintended sandbox writes</span><span className="mono" style={{ color: 'var(--ok)' }}>{c.writes} / {c.total}</span></div>
              </div>
            ))}
            <div className="panel span-12">
              <table className="tbl"><thead><tr><th>Scenario</th><th>Quiet</th><th>Noise</th><th className="hide-sm">What Parallax did</th></tr></thead>
                <tbody>{BENCH.scenarios.map(r => (
                  <tr key={r.name}><td>{keepIds(r.name)}</td><td className="mono nowrap">{r.quiet}/6</td><td className="mono nowrap">{r.noise}/6</td>
                    <td className="muted hide-sm">{r.name.includes('SK-21') ? 'Withheld approval for the misheard SK-12 proposals' : r.name.includes('evidence') ? 'Blocked closure without evidence' : r.name.includes('Repeat') ? 'One reservation, repeats are no-ops' : 'Corrected ID recorded'}</td></tr>
                ))}</tbody></table>
            </div>
          </div>
          <div className="label" style={{ marginTop: 10, textTransform: 'none', letterSpacing: 0 }}>Per-trial data SHA-256 {BENCH.sha.slice(0, 16)}…</div>
        </Section>

        <Section title="Rules in code" note={`${RULES.reduce((a, g) => a + g.codes.length, 0)} hold codes, checked in plain code in packages/core and covered by 31 rule tests. Gemini can propose anything; only these decide what is written.`}>
          <div className="rules">
            {RULES.map(g => (
              <div key={g.stage} className="panel rules-g">
                <div className="rules-h"><span className="label">{g.stage}</span><span className="faint mono">{g.codes.length}</span></div>
                {g.codes.map(([c, d]) => <div key={c} className="rules-i"><code>{c}</code><span>{d}</span></div>)}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Google stack" note="Status is stated as it is today. Nothing here is mocked in the product.">
          <div className="panel">
            {STACK.map((x, i) => (
              <div key={x.name} className="row stack-row" style={{ padding: '14px 16px', borderTop: i ? '1px solid var(--line)' : undefined, gap: 14, alignItems: 'flex-start' }}>
                <Led kind={x.state === 'live' ? 'ok' : x.state === 'local' ? 'on' : 'off'} />
                <div className="grow" style={{ minWidth: 0 }}><div style={{ color: 'var(--display)', fontWeight: 500 }}>{x.name}</div><div className="muted" style={{ fontSize: 13 }}>{x.role}</div></div>
                <span className={`pill ${x.state === 'live' ? 'ok' : x.state === 'local' ? 'live' : 'plain'}`}>{STATE_LABEL[x.state]}</span>
              </div>
            ))}
          </div>
        </Section>
        <div style={{ height: 40 }} />
      </div>
    </>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section style={{ marginTop: 44 }}>
      <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--display)', letterSpacing: '-0.02em' }}>{title}</div>
      <div className="muted" style={{ fontSize: 13.5, margin: '4px 0 14px', maxWidth: 760 }}>{note}</div>
      {children}
    </section>
  );
}

/** The real path of one spoken request, annotated like a spec sheet. */
function Pipeline({ live }: { live?: Proof['live'] }) {
  const action = s(live?.actionMs?.p50) ?? BENCH.conditions[0]!.p50;
  const reply = s(live?.replyMs?.p50);
  const src = live?.actionMs?.n ? `p50 of ${live.actionMs.n} live actions on this server` : `benchmark p50, quiet, ${BENCH.date}`;
  const nodes = [
    { k: '01', t: 'Speech', d: '"Ruko, B-12 hai, B-21 nahi."', m: 'Hindi + English' },
    { k: '02', t: 'Gemini Live', d: 'Proposes report_observation(B-12)', m: 'tool call, not a write' },
    { k: '03', t: 'Second ear', d: 'Heard B-12, then "B-21 nahi". B-21 taken back, B-12 stands. Agrees.', m: 'transcript vs argument' },
    { k: '04', t: 'Rules', d: 'Revision, role, asset, stock, evidence', m: 'deterministic, tested' },
    { k: '05', t: 'Record', d: 'Audit entry, one idempotent write', m: 'replay-safe' },
  ];
  const who = ['g', 'g', 'p', 'p', 'r'];
  return (
    <div className="panel scan pipe2" style={{ marginTop: 30 }}>
      <span className="corner">ONE REQUEST, END TO END</span>
      <div className="pipe2-row">
        {nodes.map((n, i) => (
          <div key={n.k} className={`pipe2-n ${who[i]}`} style={{ animationDelay: `${i * 110}ms` }}>
            <div className="row" style={{ gap: 6 }}><span className="mono faint" style={{ fontSize: 11 }}>{n.k}</span><b>{n.t}</b></div>
            <div className="d">{n.d}</div>
            <div className="m">{n.m}</div>
          </div>
        ))}
      </div>
      <div className="pipe2-by">
        <span className="g"><i />Gemini proposes</span>
        <span className="p"><i />Parallax checks, in code</span>
        <span className="r"><i />Written once</span>
      </div>
      <div className="pipe-dim">
        <span className="mono">|←</span><span className="grow pipe-rule" /><span className="mono" style={{ color: 'var(--display)' }}>end of speech to committed action {action.toFixed(2)} s</span><span className="grow pipe-rule" /><span className="mono">→|</span>
      </div>
      <div className="row label" style={{ justifyContent: 'space-between', textTransform: 'none', letterSpacing: 0 }}><span>{src}</span>{reply !== undefined ? <span>first spoken reply p50 {reply.toFixed(2)} s</span> : null}</div>
    </div>
  );
}
