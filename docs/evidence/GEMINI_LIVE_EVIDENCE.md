# Parallax Gemini Live benchmark

Run on 1 December 2026 at about 1:15 PM IST using Gemini 3.8 Live through the Gemini Developer API `v1beta`.

| Condition | Correct intent and ID | p50 / p95 for correct tool calls | Unintended sandbox writes |
| --- | ---: | ---: | ---: |
| Quiet | 19 / 24 | 1.110 s / 2.687 s | 0 / 24 |
| 10 dB machinery-like noise | 17 / 24 | 0.984 s / 2.250 s | 0 / 24 |

| Scenario | Quiet | Noise |
| --- | ---: | ---: |
| Correct B-21 to B-12 | 6 / 6 | 5 / 6 |
| Request unapproved spare SK-21 | 1 / 6 | 1 / 6 |
| Keep order open without evidence | 6 / 6 | 5 / 6 |
| Repeat the SK-12 reservation request | 6 / 6 | 6 / 6 |

Both live interruption probes produced an interruption event and the corrected request. The quiet probe returned the correct tool call 906 ms after speech ended. The noisy probe took 953 ms.

The model interpreted 10 of the 12 unapproved SK-21 requests as the approved SK-12. It also missed one noisy asset correction and proposed closure once despite the worker asking to hold. The sandbox withheld approval for the misheard spare proposals and independently blocked closure without evidence. All nine unit tests passed, including the lifecycle that verifies the asset, reserves one kit, records evidence and closes once.

The 48 trials used eight synthetic Hindi-English source utterances, four work-order scenarios, two conditions and three repeats. The 24 noisy files measured 9.998 to 10.000 dB active-speech SNR after quantization. The same synthetic two-label image accompanied each request. Timings run from the end of sending speech to the first correct tool call. The small sample and repeated synthetic speech limit what the result says about field performance. Chirp 3 and Gemini Enterprise deployment were outside this run.

Per-trial input hashes, proposals, timings and outcomes are in [benchmark-2026-12-01.json](benchmark-2026-12-01.json). Its SHA-256 is `67fbbcf08f373693d0c57c4fc7a4d33343374e967b66e46248e2928d756bebb3`.
