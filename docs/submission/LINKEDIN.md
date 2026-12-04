# LinkedIn post (#BuildwithGemini)

Post after the public link and video exist. Attach the video natively (not a YouTube link). Paste the text below the line.

---

In a maintenance bay, one person says "B-21", the other hears "B-12", and the wrong pump gets a new seal.

For the Build with Google Gemini hackathon I built Parallax: crews talk to Gemini Live in Hindi, English or both, and the work order only moves when both people agree on the same asset.

What I learned building it: the model is good, and still wrong in ways that matter. In my benchmark, Gemini Live heard an unapproved spare "SK-21" as the approved "SK-12" in 10 of 12 tries. So Parallax never writes on the model's word alone:

- Gemini proposes a tool call
- A "second ear" checks the ID against what the person actually said
- Deterministic rules check revision, role, stock and evidence
- A supervisor approves closure with an explicit yes

Result in the benchmark sandbox: 0 unintended writes in 48 trials, about 1.1 s from end of speech to a checked action. (Small sample, synthetic speech.)

Also in the build (the first four were run against real Gemini):
- Ask the record: "What did I say about the tag?" is answered with a quote, read-only
- Ask the last shift: the next crew can question the handover
- Spoken handover in English, Hindi and Kannada (Tamil is built, not yet run live)
- Spoken safety stop: a bare "Stop" holds the job before Gemini replies
- Black box replay: the order is re-derived from the audit log, so any edit shows
- A mistakes-stopped report: every wrong asset, wrong part and missing proof that was blocked

Built with Gemini Live, Gemini Flash (camera tag reading and the shift handover) and the Agent Development Kit. The supervisor agent is built with ADK and ready to register in Gemini Enterprise.

Thanks to Hack2Skill, YourStory and Google Cloud India.

[video] [link]

#BuildwithGemini #GeminiLive #GoogleCloud #AgenticAI
