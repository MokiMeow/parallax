# Parallax demo video (target 1:50, hard cap 2:00)

One idea carries the whole film: **two people, one pump, two different answers, and the system catches it before anyone opens the wrong machine.** Everything else is proof.

## How it is recorded

| Part | Tool | Why |
|---|---|---|
| Phone screen + phone audio | scrcpy (mirrors the Android phone to the laptop, with audio) captured by OBS | Phone and board in one frame, one take, perfectly in sync. Gemini's real voice is recorded clean, not through a mic. |
| Laptop screens (board, /demo, Gemini Enterprise) | OBS, 1920 x 1080, 60 fps | Smooth motion; one canvas with the phone on the left and the board on the right. |
| Voice-over | Your own voice, recorded on a phone in a quiet room (or a closet with clothes), read from this script | Real person, real accent: judges trust it more than a synthetic narrator. Gemini's live replies stay as they are. |
| Edit | DaVinci Resolve (free) or CapCut | Cuts, zoom-ins, burned-in captions, low music bed ducked under speech. |
| Music | YouTube Audio Library track (free licence), very low, only intro and outro | Never over Gemini or the voice-over. |

Live takes use the deployed site: https://parallax-345817777316.asia-south1.run.app. Press Start fresh on `/try` before every take. Open the field page in a fresh browser tab so Anjali does her scripted misread.

**Voice-over length:** about 1 minute 25 seconds of narration (about 210 words at a calm pace), leaving room for Gemini's own voice in the live shots.

## Storyboard

| # | Time | Picture | Sound / voice-over | On-screen text |
|---|---|---|---|---|
| 1 | 0:00 to 0:05 | Black. Two phone screens fade in side by side, each showing a big tag: B-12 on the left, B-21 on the right. | Two real voices, overlapping: "B-12." "B-21." Then silence. | Same pump. Two answers. |
| 2 | 0:05 to 0:14 | Slow push in on the two tags. | VO: "On a plant floor, the wrong machine gets opened because two people heard two different things. Voice AI makes that faster. Not safer." | |
| 3 | 0:14 to 0:20 | Parallax logo, then the line builds word by word. | VO: "Parallax is voice work orders where Gemini listens, and rules decide." | Gemini listens. Rules decide. |
| 4 | 0:20 to 0:34 | Split screen: phone (Ravi, field) left, board right. Tap the mic. | Ravi speaks: "I'm at pump B-12." Gemini (real): "Got it, B one two." | Live. Gemini Live on Google Cloud. |
| 5 | 0:34 to 0:50 | The demo partner card: Anjali walks, reads, "Tag says B-21." Board turns red. Zoom on the red hold. | Gemini (real): "Anjali read B two one but you said B one two, so the job is on hold until you agree." VO, short: "Two separate conversations. One shared record. The mismatch stops the job." | Held before anyone opens the pump |
| 6 | 0:50 to 1:00 | Tap "Ask Anjali to look again". B-12. Ravi confirms by voice. Board goes green. | Gemini: "Both of you agree on B one two, the hold is cleared." | Cleared only when both agree |
| 7 | 1:00 to 1:12 | Phone: Ravi says "Ruko! Ruko!" Instant red. Gemini answers in Hindi. Quick cut: Reply in set to Kannada, one Kannada answer. | Gemini (real, Hindi): "Theek hai, kaam rok diya gaya hai." VO: "Any worker can stop the job in their own language." | Stop in English, Hindi, Kannada, Tamil, Telugu |
| 8 | 1:12 to 1:22 | /demo fast montage: wrong spare SK-21 blocked, stores read-back of SK-12, missing photo blocks submit. | VO: "The same rules block the wrong spare part and a job closed without proof." | Wrong part blocked. No proof, no close. |
| 9 | 1:22 to 1:32 | Phone: "What did I say about the tag?" Gemini quotes the record. | Gemini: "You said, I'm at pump B one two." VO: "Every word is on the record, and Gemini quotes it instead of guessing." | Quotes, not guesses |
| 10 | 1:32 to 1:44 | Gemini Enterprise web app: supervisor types "Why is WO-1042 held?" The Parallax agent answers using its tools. | VO: "Supervisors ask the same record from Gemini Enterprise, through an agent built with ADK." | Gemini Enterprise + ADK agent |
| 11 | 1:44 to 1:53 | Quick proof strip: Cloud Run service, Agent Engine, test count, benchmark figure. | VO: "Deployed on Cloud Run. In our test of 48 tricky spoken turns, zero wrong writes reached the record." | 0 wrong writes in 48 trials (synthetic speech test) |
| 12 | 1:53 to 2:00 | End card with the live link and a QR code. | Music out. VO: "Gemini proposes. Rules decide. People approve." | Try it: /try |

## Rules for the cut

- Never fake a reply, a number or a screen. Keep real latency and real Gemini words. If Gemini words a line differently on the day, keep its real line and adjust the caption.
- Say plainly that Anjali is a demo partner (the card says "Simulated"); the caption in shot 5 can read "Anjali: scripted demo checker".
- Captions on screen for every spoken line, in English, including the Hindi and Kannada replies.
- Check the benchmark figure in docs/evidence before quoting it, and call it a synthetic speech test.
- First 5 seconds must work with the sound off: the two big tags carry the hook.

## Take checklist

- [ ] Phone: Do Not Disturb, brightness up, battery saver off, Chrome, site open on /try.
- [ ] Laptop: notifications off, one browser window, zoom 100%, /board open.
- [ ] scrcpy running with audio; OBS scene: phone left, board right, 1920 x 1080.
- [ ] Start fresh on /try, then open the field page in a new tab (fresh scripted misread).
- [ ] Headphones on the laptop so Gemini's voice does not echo into the phone mic.
- [ ] One dry run of shots 4 to 7. Keep the take where every line lands.
