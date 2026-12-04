# Parallax demo video (target 1:45, hard cap 2:00)

Recorded on the local build at 1440 x 900 (laptop) plus one phone (or Edge at 390 px) for the field screen.
Voice is yours, Hindi-English as you naturally speak. Captions on screen for every spoken line.
Reset before each take: `node scripts/simulate.mjs http://127.0.0.1:8080 parallax-demo local-admin` is the scripted fallback if a live take goes wrong; replay step by step with the last argument (0 to 7).

| Time | Screen | You say (voice-over or live) | What must be visible |
|---|---|---|---|
| 0:00 to 0:10 | Join page, readout looping | VO: "In a plant, the wrong pump gets fixed because two people heard two different tags. Parallax stops that, by voice." | Headline, the WO-1042 readout |
| 0:10 to 0:30 | /field on the phone, tap the orb | Live: "Main B-21 pe hoon." Then: "Ruko, B-12 hai, B-21 nahi." | Transcript in Hindi-English, Gemini proposal card, Heard B-12, B-21 taken back, green LED |
| 0:30 to 0:45 | /board split: field B-12, checker B-21 | VO: "The checker sees B-21. Parallax holds the order: no spare, no work, until both agree." | Red ASSET MISMATCH hold, convergence lines diverging |
| 0:45 to 0:58 | /checker | Live: "Haan, B-12 confirm." | Lines converge, step 01 complete, hold clears |
| 0:58 to 1:15 | /stores | Live: "S K one two, reserve karo." Then interrupt Gemini mid-reply: "Ek minute, pehle stock batao." | Readback, reservation, barge-in counter goes to 1, latency numbers |
| 1:15 to 1:28 | /field camera, hold the SK-12 label | Live: "Part tag dikha raha hoon." | "Gemini read the tag: SK-12, matches" chip on the camera |
| 1:28 to 1:40 | Supervisor approves (adk web or Board fallback), then Handover tab, click Hindi | VO: "The supervisor approves with an explicit yes. The next shift gets a handover written by Gemini from the record only." | Closure receipt, Hindi handover note |
| 1:40 to 1:45 | /proof | VO: "Gemini proposes. Rules decide. People approve." | Pipeline strip, 0/48 unintended writes |

Rules for the cut
- Show the real latency numbers that appear; do not edit them.
- Keep one interruption on camera (PS02 asks for it).
- If Gemini mishears on a take, keep it if the second ear catches it: that is the product working.
- No music over speech; a low bed only on the intro and outro.
- Optional beat (only if it was checked against real Gemini first): on the Handover tab press play for the spoken Hindi note, or ask the checker "B-12 pe stores ne kya bola tha?" and show Gemini quoting the Conversation panel. Both are built and unit tested; neither is verified on real Gemini yet. Cut it if it does not work on the take.
