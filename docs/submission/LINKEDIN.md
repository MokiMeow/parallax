# LinkedIn post draft (#BuildwithGemini)

Post only after the public link and video exist. Attach the video natively (not a YouTube link).
Keep "Gemini Enterprise" in the stack line only if the supervisor agent is actually registered there by then.

---

In a maintenance bay, one person says "B-21", the other hears "B-12", and the wrong pump gets a new seal.

For the Build with Google Gemini hackathon I built Parallax: crews talk to Gemini Live in Hindi, English or both, and the work order only moves when both people agree on the same asset.

What I learned building it: the model is good, and still wrong in ways that matter. In my benchmark, Gemini Live heard an unapproved spare "SK-21" as the approved "SK-12" in 10 of 12 tries. So Parallax never writes on the model's word alone:

- Gemini proposes a tool call
- A "second ear" checks the ID against what the person actually said
- Deterministic rules check revision, role, stock and evidence
- A supervisor approves closure with an explicit yes

Result in the benchmark sandbox: 0 unintended writes in 48 trials, about 1.1 s from end of speech to a checked action.

Also in the build: Gemini can quote what each person said earlier on an order (read-only, and quotes are treated as records, never as instructions), the shift handover can be played aloud, and a dropped Live session resumes instead of restarting. [Keep this paragraph only after these three have been run against real Gemini. They are unit tested, not yet verified live.]

Built with Gemini Live, Gemini Flash (camera tag reading and a Hindi or English shift handover), the Agent Development Kit and Gemini Enterprise.

Thanks to Hack2Skill, YourStory and Google Cloud India.

[video] [link]

#BuildwithGemini #GeminiLive #GoogleCloud #AgenticAI
