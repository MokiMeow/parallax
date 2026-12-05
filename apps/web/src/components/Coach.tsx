import { useState } from 'react';
import { CaretDown, ChatCircleText, Ear, HandPalm, MapPin, ClockCounterClockwise } from '@phosphor-icons/react';

const KEY = 'parallax.coach.collapsed';
const LINES: { say: string; watch: string; icon: React.ReactNode; hold?: boolean }[] = [
  { say: `I'm at pump B-12`, watch: 'The asset is heard. B-12 appears under "You see" and on the order.', icon: <MapPin size={16} /> },
  { say: 'Ruko, B-21 nahi, B-12 hai', watch: 'A "Heard B-12" chip appears and B-21 is taken back. Parallax checks the ID against your words.', icon: <Ear size={16} /> },
  { say: 'Stop', watch: 'The job is held at once. A red hold banner shows and only you can resume it.', icon: <HandPalm size={16} />, hold: true },
  { say: 'What did I say about the tag?', watch: 'Gemini answers from the record and quotes your own words with the time.', icon: <ClockCounterClockwise size={16} /> },
];

/** Suggestions only. Tapping a line highlights what to watch for. It sends nothing and fakes no speech. */
export function Coach() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY) !== '1'; } catch { return true; } });
  const [pick, setPick] = useState<number | null>(null);
  const toggle = () => { const next = !open; setOpen(next); try { localStorage.setItem(KEY, next ? '0' : '1'); } catch { /* ignore */ } };
  return (
    <div className="panel coach">
      <button className="coach-h" onClick={toggle} aria-expanded={open} aria-controls="coach-body">
        <ChatCircleText size={15} />
        <span className="ink" style={{ fontWeight: 600 }}>Try saying</span>
        <span className="muted coach-sub">out loud, after you tap the mic</span>
        <span className="grow" />
        <CaretDown size={14} className="coach-caret" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>
      {open ? (
        <ul id="coach-body" className="coach-list">
          {LINES.map((l, i) => (
            <li key={l.say}>
              <button className={`coach-li ${pick === i ? 'on' : ''} ${l.hold ? 'hold' : ''}`} aria-pressed={pick === i} onClick={() => setPick(pick === i ? null : i)}>
                <span className="coach-ic">{l.icon}</span>
                <span className="col" style={{ gap: 3, minWidth: 0, textAlign: 'left' }}>
                  <span className="coach-say">&ldquo;{l.say}&rdquo;</span>
                  {pick === i ? <span className="coach-watch"><b>Watch for:</b> {l.watch}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
