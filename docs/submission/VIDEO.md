# Parallax demo video (target 1:45 to 2:00, hard cap 2:00)

Plan: the rules story runs on the `/demo` director page (12 beats). Three short live voice takes on `/field` are recorded separately and cut in. Then black box replay, `/report`, and a 5 second close.

## Pre-flight checklist

- [ ] Server running on the local build: http://localhost:8080
- [ ] Reset the demo data: `node scripts/simulate.mjs http://127.0.0.1:8080 parallax-demo local-admin 0` (or press R on `/demo`)
- [ ] Admin key typed into the `/demo` page (the admin key set on the server; it stays in session storage)
- [ ] Crew code: `parallax-demo`
- [ ] Window 1920 x 1080, browser zoom 100%
- [ ] Close every other tab and app that can pop up a notification
- [ ] Microphone works and is chosen in the browser; speakers off or headphones on, so Gemini's voice does not feed back
- [ ] `/demo`: press H to hide the controls before recording, press H again to bring them back
- [ ] Do one dry run of each live take before recording. Keep the take that works.
- [ ] Captions on screen for every spoken line. No music over speech; a low bed only on the intro and outro.

## Shot list

| # | Time | Screen / URL | What to do | Caption | Voice-over |
|---|---|---|---|---|---|
| 1 | 0:00 to 0:08 | http://localhost:8080/demo, beat 1 | Controls hidden (H). Press Auto play. | One order. Two people. Rules in code. | "In a plant, the wrong pump gets fixed because two people heard two different tags. Parallax stops that, by voice." |
| 2 | 0:08 to 0:20 | /demo beat 2 | Let Auto play run. | B-12 vs B-21: held | "The field worker says B-12. The checker hears B-21. The order is held. Nothing moves." |
| 3 | 0:20 to 0:30 | /demo beat 3 | Let it run. | Both confirm B-12 | "The hold clears only after two matching reads and two confirmations." |
| 4 | 0:30 to 0:46 | `/field`, live take 1 (recorded separately) | Tap the orb. Say: "Main B-21 pe hoon." Then: "Ruko, B-21 nahi, B-12 hai." Show the Heard chip in the tool card. | Live voice. The second ear heard the correction. | "Gemini Live takes the correction in Hindi and English. A second ear checks the ID against what was actually said." |
| 5 | 0:46 to 0:56 | /demo beats 4 and 5 | Cut back to the director page. | Wrong spare blocked. SK-12 reserved. | "The wrong spare, SK-21, is blocked. Stores reads back SK-12, and one kit is reserved." |
| 6 | 0:56 to 1:06 | `/field`, live take 2 (recorded separately) | While a job is open, say only: "Stop". Show the board hold marked "Stopped by voice". | Say "Stop". The job holds at once. | "A bare stop word holds the job before Gemini even replies. A correction like 'Ruko, B-12 hai' is not a stop." |
| 7 | 1:06 to 1:16 | /demo beats 6 to 10 | Let Auto play run fast (use Next if short on time). | Missing photo blocks submit. Closed once. | "Submit is blocked without the completion photo. The supervisor returns it once, approves it, and a second approve changes nothing." |
| 8 | 1:16 to 1:30 | `/field`, live take 3 (recorded separately) | Ask: "What did I say about the tag?" Show the answer and the Conversation panel. | Ask the record. The answer is a quote. | "Anyone can ask what was said earlier. The answer is a quote from the record, not a guess." |
| 9 | 1:30 to 1:42 | http://localhost:8080/board, order WO-1042 | Click Replay on the order. Step through. Show it matches. | Black box replay: re-derived from the audit log | "Black box replay re-derives the order from the audit log alone. If the log or the order is edited, it stops matching." |
| 10 | 1:42 to 1:52 | http://localhost:8080/report | Scroll the list of blocked commands once. | Mistakes stopped | "The mistakes report lists every wrong asset, wrong part and missing proof that was stopped, and what it would have done." |
| 11 | 1:52 to 1:57 | http://localhost:8080/proof | Hold on the pipeline strip and the 0/48 figure. | Gemini proposes. Rules decide. People approve. | "Gemini proposes. Rules decide. People approve." |
| 12 | 1:57 to 2:02 (cut to fit 2:00) | Plain end card | Text only. | Gemini Live, Gemini Flash, ADK. Cloud Run ready. | (none) |

Trim to land at 1:45 to 2:00: shorten shots 5 and 7 first. The end card is 5 seconds; start it at 1:55 if needed.

## Rules for the cut

- Show the real latency numbers that appear; do not edit them.
- Keep one interruption on camera if there is room (PS02 asks for it).
- If Gemini mishears on a take, keep it if the second ear catches it: that is the product working.
- The benchmark figures to quote are 0 unintended writes in 48 trials and about 1.1 s median to a checked action, from `docs/evidence/benchmark-2026-12-01.json`. Say it is a small synthetic-speech benchmark.
- Do not say it runs on Google Cloud. Nothing is deployed yet. The closing line says the supervisor agent is built with ADK and ready to register in Gemini Enterprise.
- Take 3 (recall) is real-Gemini verified (PROMISES P31). Session resumption (P33) is unit tested only: do not show or mention it.

## If Gemini is slow on a take

1. Wait up to 5 seconds. A slow first reply is normal; keep it if it lands.
2. If there is no reply, tap the orb to end the session, start again, and re-record the take. Do at most 3 tries.
3. If it still fails, use the scripted fallback for that beat: `node scripts/simulate.mjs http://127.0.0.1:8080 parallax-demo local-admin N` (N from 0 to 7 replays the story step by step), or type the line as a text turn (the stop word and the recall question both work typed). Caption it "typed fallback" if the voice is not shown.
4. For take 2, a typed "Stop" held WO-1042 at once on real Gemini (PROMISES P35), so the typed version is a fair stand-in.
5. Never fake a reply. If a take cannot be done, cut that shot and let the voice-over carry the rules story from `/demo`.
