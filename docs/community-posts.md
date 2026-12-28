# Community posts (copy-paste)

## BNB Chain Privacy Hackathon group (Telegram / Discord)

Hi all. We just shipped our Zama-track entry on BSC testnet: Confidential Signals.

Analysts publish trading signals whose entry / stop / target stay FHE-encrypted. Paying followers decrypt them; everyone else only sees the outcome, settled on-chain against Chainlink and accepted with Zama KMS signatures. First verifiable track record built from signals nobody could front-run.

Live demo: https://cybersecureaid.github.io/decfreedom-confidential-signals/
Repo + docs: https://github.com/CyberSecureAID/decfreedom-confidential-signals

Feedback welcome, especially on the confidentiality design (CONFIDENTIALITY.md). Happy to test other teams' demos in return.

## Zama community (Discord #showcase or forum)

Built on FHEVM for the BNB Chain Privacy Hackathon: Confidential Signals.

What FHE does here: the contract checks stop < entry < target on ciphertexts at publish time, updates encrypted filled / hit flags every time anyone pokes it with a Chainlink price, and computes the encrypted outcome at expiry. It is made publicly decryptable and only finalized with `FHE.checkSignatures`. Per-follower access uses `FHE.select(paid, level, 0)` handles with ACL grants, and payment is an ERC-7984 confidential token.

Two things worth a look if you are building on BSC testnet: key verification against KMSGeneration on Sepolia from the SDK, and a permissionless keeper that carries the KMS proof back on-chain (scripts/keeper.mjs).

Demo: https://cybersecureaid.github.io/decfreedom-confidential-signals/
Code: https://github.com/CyberSecureAID/decfreedom-confidential-signals
