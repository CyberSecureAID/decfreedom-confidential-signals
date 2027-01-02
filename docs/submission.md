# HackQuest submission — copy-paste texts

**Project name**
Confidential Signals by DecFreedom

**One-liner (tagline)**
Verifiable trading track records on BNB Chain without revealing the strategy: entry, stop and target stay FHE-encrypted with the Zama Protocol; outcomes are settled on-chain and verified with KMS signatures.

**Track**
Zama — Confidential Onchain Finance

**Short description (≈ 100 words)**
Confidential Signals lets an analyst publish trading signals whose entry, stop and target are encrypted with fully homomorphic encryption (Zama FHEVM) on BNB Smart Chain. Only paying followers can decrypt them; payment itself uses an ERC-7984 confidential token. At expiry the contract settles each signal on the encrypted levels against a Chainlink price and publishes only the outcome, accepted on-chain solely with valid Zama KMS signatures. The result is a public, auditable track record built from signals nobody but the subscribers could read. Live on BSC testnet with a permissionless keeper, 20 tests, Slither-clean contract, verified source and full documentation.

**Long description**
Problem. Trading-signal services run on trust: public signals are copied the moment they are posted, so nobody publishes real ones; private signals (Telegram, Discord) are unverifiable, so "track records" are screenshots. Verifiable and confidential have been mutually exclusive.

Solution. With the Zama Protocol the contract can compute on encrypted prices. An analyst encrypts entry / stop / target in the browser and publishes only ciphertext handles. The contract checks the levels' consistency on ciphertexts (stop < entry < target for a long), stores them, and lets paying followers decrypt via `FHE.select(paid, level, 0)` handles granted per user. Anyone can "poke" the signal with the Chainlink price; the contract updates encrypted fill / target / stop flags. At expiry it computes the encrypted outcome, makes it publicly decryptable and only finalizes it with KMS signatures verified by `FHE.checkSignatures`. Levels are never written in clear to storage, logs or return values.

Why confidentiality is essential. Without FHE the product cannot exist: either the strategy is public (worthless) or the record is unverifiable (worthless). FHE is what makes the settlement logic run without any party, including the contract owner, seeing the levels.

What is delivered.
- Solidity contract (`ConfidentialSignals.sol`) on BSC testnet, Sourcify-verified, with per-signal oracle snapshot, ERC-7984 confidential payments, Ownable2Step and ReentrancyGuard.
- dApp (Vite + viem + @fhevm/sdk): encryption in the browser, EIP-712 decryption permits, candlestick charts, English/Spanish, guided tour, "Verify it yourself" tab.
- Permissionless keeper (GitHub Actions, every 10 min) that pokes, seals and finalizes with the KMS proof.
- Goldsky instant subgraph indexing every contract event, consumed by the dApp (RPC fallback).
- Mainnet readiness: the same bytecode is pre-deployed and verified on BNB Smart Chain mainnet (publishing paused, wired to the real Chainlink feeds), ahead of Zama's announced Q1 2027 BNB mainnet; only `unpause` separates testnet from mainnet.
- 17 end-to-end tests on the FHEVM mock, CI on every push.
- CONFIDENTIALITY.md (data classification, flows, ACL invariants, trust model, limits) and SECURITY.md (self-review with two findings fixed before launch, gas table, mainnet checklist).

Context. Confidential Signals is the confidential layer of DecFreedom (decfreedom.com), a non-custodial crypto platform live on BNB Smart Chain whose Signals and Track Record features exist in production today. This hackathon build is their FHE version and the path to shipping them confidentially.

**Links**
- Live demo: https://cybersecureaid.github.io/decfreedom-confidential-signals/
- Repository: https://github.com/CyberSecureAID/decfreedom-confidential-signals
- Contract (BSC testnet): https://testnet.bscscan.com/address/0x2420bf707c22bfbe7f962c13c24fa70ab0ae36f1
- Same contract pre-deployed on BSC mainnet, paused (readiness proof, awaiting Zama's mainnet activation): https://bscscan.com/address/0xf27ddc3676421ddc776212a9b2182bd2c511a2d9#code
- Confidentiality design: https://github.com/CyberSecureAID/decfreedom-confidential-signals/blob/main/CONFIDENTIALITY.md
- Security review: https://github.com/CyberSecureAID/decfreedom-confidential-signals/blob/main/SECURITY.md
- Demo video (95 s): in the repo at `docs/demo.mp4` — host it on YouTube/Vimeo (unlisted is fine) and paste that link here for the submission.
- X thread: [pending]

**Tech stack**
Solidity 0.8.27 · Zama FHEVM (@fhevm/solidity 0.14) · @fhevm/sdk · OpenZeppelin 5 + confidential-contracts (ERC-7984) · Chainlink Data Feeds · Hardhat 3 · viem · Vite · GitHub Actions

**Team**
DecFreedom (Jesús, founder, product & operations). Built with AI assistance (Claude) for engineering; all design decisions, reviews, deployments and operations by the team.

**Disclosure**
Testnet only. Test tokens have no value. AI-assisted development disclosed above.
