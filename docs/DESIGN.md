# Parallax design direction (v2, 4 Dec 2026)

## What we are showing
Parallax is an operations tool for a maintenance crew and their supervisor. Judges should read it in five seconds as
"a serious product a plant would buy", and see the one idea: two people, one asset, one record, with Gemini proposing
and rules deciding. The UI is quiet so that the one red hold and the one green confirmation are what you notice.

## Research it is based on
- Your X bookmarks: Dom's terminal redesign (light sidebar grouped by state with tiny status icons; an agent log with
  dots, verbs and tree-indented results), Flo's agent tree and affectUI (agent runs, tool calls, approvals), Phil Pitus's
  merge-conflict card, Damir's "landing page as a book" (daylight, paper, calm), Nothing-style design skill (dark + light).
- Linear (product shot as the hero, small type, one accent) and Anthropic (editorial, generous space, plain language).
- Rejected from v1: all-black screens, dot-matrix numerals everywhere, scan sweeps on hover, LED glows, ticker. They
  were decoration, not information.

## Rules
- Light, cool neutral. Page #F6F7F9, cards #FFFFFF, hairline #E6E8EB. No warm cream, no gold, no purple.
- One accent: signal blue #2B6BFF for Gemini, live and primary actions. Red #E5484D only for holds and mismatches.
  Green #17A05D only for confirmed. Nothing else carries colour.
- Type: Inter (UI), Geist Mono (IDs, tool names, numbers). Sizes 12/13/14/16/20/28/44. Tight tracking on headings.
- Asset and part IDs are physical tags: white plate, hairline, mono. They are the hero object of the product.
- Motion explains state, nothing loops for show: rows fold in, checks draw, numbers tick once, the running spinner
  only while Gemini or a rule is working. Hover is a border and background change, never an animation.
- Every agent action reads like a tool call: tool name in mono, one-line human summary, status, latency, and the
  check Parallax ran. Approvals are decisions with two clear answers.
- Phone first for field, checker and stores. The talk button lives under the thumb.

## Components taken (MIT, affectUI free tier, credited in the file header)
Tool Call Card, Decision Inbox, Progress Tracker, Number Ticker, Thinking Loader. Themed through their --aui-* tokens.
