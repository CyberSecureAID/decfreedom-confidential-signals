# X thread (English) — post from the DecFreedom account

Attach: the 30-second video on tweet 1; screenshots on 3, 4 and 6 (Track record, a decrypted card with the chart zones, the Verify tab).
Tag in tweet 1: @zama_fhe @BNBCHAIN. Hashtags only in the last tweet.

---

**1/**
Every trading signal you have ever paid for was a screenshot.

We built the alternative for the BNB Privacy Hackathon: Confidential Signals, trading signals whose entry, stop and target are FHE-encrypted on BNB Chain with @zama_fhe, settled on-chain, verifiable by anyone.

Live on BSC testnet 👇

**2/**
The problem is simple. A public signal is free to copy the second it is posted, so nobody publishes real ones. A private signal (Telegram, Discord) is unverifiable, so track records are screenshots.

You cannot have verifiable AND confidential. Until FHE.

**3/**
How it works:
• The analyst encrypts entry / stop / target in the browser (Zama SDK) and publishes only ciphertext handles.
• Paying followers decrypt them; the public sees dots.
• The contract settles the signal ON THE ENCRYPTED LEVELS against a Chainlink price.

**4/**
At expiry the contract computes the outcome in encrypted form, makes it publicly decryptable, and only accepts the result together with the Zama KMS signatures (FHE.checkSignatures).

So a "Win" on the track record is a cryptographic fact, not a claim.

**5/**
What stays private, forever: the three levels, the fill/target/stop state, whether a follower actually paid (ERC-7984 confidential payment).
What is public: who, which pair, direction, timing, outcome.

That is the whole design, documented in CONFIDENTIALITY.md.

**6/**
Shipped, not slides:
• 20 tests, Slither clean, CI on every push
• Source verified (Sourcify) on BSC testnet
• Permissionless keeper settling signals every 10 min
• Self-audit with two real findings fixed before launch (SECURITY.md)
• A "Verify it yourself" tab with every address and finalize tx

**7/**
Confidential Signals is the confidential layer of DecFreedom, a non-custodial crypto platform live on BNB Smart Chain. The analysts, the track record and the Signals product already exist in production; this is what they become with FHE.

**8/**
Try it (testnet, test money):
Demo: cybersecureaid.github.io/decfreedom-confidential-signals
Code & docs: github.com/CyberSecureAID/decfreedom-confidential-signals

Built for the BNB Privacy Hackathon, Zama track. #FHE #BNBChain #Zama #DeFi #privacy
