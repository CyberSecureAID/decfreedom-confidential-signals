# Confidential Signals — 30-second commercial (script for Higgsfield)

**Format:** 30 seconds exactly · 16:9 (1920×1080) · also export 9:16 for X/TikTok if the tool allows
**Tone:** premium fintech, calm confidence, dark UI with brushed-gold accents (match the DecFreedom logo)
**Music:** low, modern, electronic pulse; one rise at 0:20; clean stop at 0:30
**Voice:** male or female, neutral English, unhurried; 72 words total
**On-screen text:** use ONLY the lines below, exactly as written (checked for spelling). Font: a clean geometric sans. No emojis.

---

## Shot list (timecodes)

**0:00–0:04 · Hook**
Visual: black screen; the DecFreedom logo (gold "D" with silver "F") fades in with a slow metallic light sweep. Behind it, faint candlestick shapes drift out of focus.
Text on screen: `Every trading signal you have ever paid for was a screenshot.`
Voice: "Every trading signal you have ever paid for was a screenshot."

**0:04–0:09 · The problem**
Visual: a generic chat-style card with "Entry · Stop · Target" numbers; the numbers glitch, then a red stamp reads `UNVERIFIABLE`. Quick cut to the same card being copied and forwarded across three phones.
Text on screen: `Unverifiable. Easy to fake. Easy to copy.`
Voice: "Unverifiable, easy to fake, and the moment it is shared, it is worthless."

**0:09–0:16 · The product**
Visual: smooth transition into the real app (screenshot 1: the Track record page). Camera pushes in on one signal card: the three levels show as encrypted dots. A thin gold scan line passes over them.
Text on screen: `Confidential Signals · encrypted on BNB Chain with Zama FHE`
Voice: "Confidential Signals encrypts the entry, stop and target on BNB Chain with fully homomorphic encryption."

**0:16–0:22 · Who sees what**
Visual: split screen. Left: a follower's view; the dots resolve into real numbers after a "Decrypt" tap (screenshot 2: decrypted levels with the green and red zones on the candlestick chart). Right: the public view keeps the dots, but the badge turns `Win`.
Text on screen: `Followers decrypt. The public verifies. The strategy stays private.`
Voice: "Paying followers decrypt the levels. Everyone else only sees the outcome, proven on-chain."

**0:22–0:27 · Proof**
Visual: the analyst card (screenshot 3: Atlas with hit rate and the score-over-time line). A subtle stamp animates in: `KMS-VERIFIED OUTCOME`. One transaction hash scrolls underneath in monospace.
Text on screen: `A track record nobody can fake. A strategy nobody can steal.`
Voice: "A track record nobody can fake, and a strategy nobody can steal."

**0:27–0:30 · Close**
Visual: logo + wordmark on black; URL under it.
Text on screen (two lines):
`Confidential Signals by DecFreedom`
`Built on the Zama Protocol · BNB Privacy Hackathon`
Voice: "Confidential Signals, by DecFreedom."

---

## Full voice-over (read at a natural pace, ~72 words, fits 30 s)

> Every trading signal you have ever paid for was a screenshot. Unverifiable, easy to fake, and the moment it is shared, it is worthless.
> Confidential Signals encrypts the entry, stop and target on BNB Chain with fully homomorphic encryption.
> Paying followers decrypt the levels. Everyone else only sees the outcome, proven on-chain.
> A track record nobody can fake, and a strategy nobody can steal.
> Confidential Signals, by DecFreedom.

## Assets to provide to the tool

1. `logo-v2.png` (transparent background) — in this repo under `web/public/`.
2. Screenshot 1: Track record page, desktop, English, with the three signal cards visible.
3. Screenshot 2: one signal card after pressing "Decrypt levels" (chart with the E/S/T lines and the green/red zones).
4. Screenshot 3: the Atlas analyst card next to "Score over time" (ideally after the first signals settle, so the line is not flat).
5. Optional: the welcome modal ("Trading signals you can verify, that nobody can copy.").

Export screenshots at 2× (Retina) and crop out browser chrome. Keep the dark background; do not add borders.

## Guardrails for the generator

- Do not invent UI, numbers or logos; only use the provided screenshots.
- Do not show MetaMask, Binance or Chainlink logos (trademarks); the words "BNB Chain" and "Zama" in text are fine.
- No faces, no stock traders, no "to the moon" imagery.
- Keep every on-screen line on screen for at least 1.5 s.
