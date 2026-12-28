# Outreach (copy-paste)

## Email to developer@zama.org

**Subject:** BNB Privacy Hackathon (Zama track) — Confidential Signals, a question on key verification from BSC testnet

Hi Zama team,

We are submitting Confidential Signals to the Zama track of the BNB Chain Privacy Hackathon: trading signals whose entry / stop / target stay FHE-encrypted, settled on-chain against Chainlink and finalized only with the KMS proof (`FHE.checkSignatures`). It is live on BSC testnet with a permissionless keeper, 20 tests and verified contracts.

Live demo: https://cybersecureaid.github.io/decfreedom-confidential-signals/
Repository: https://github.com/CyberSecureAID/decfreedom-confidential-signals

One technical question, so we document it correctly: from BSC testnet, `createFhevmClient` only works for us when `options.keyVerification` points to KMSGeneration on Ethereum Sepolia (the BSC chain descriptor in the SDK does not carry it). Is that the intended configuration for BSC, and will BSC mainnet verify keys against Ethereum mainnet in the same way? We would like to state this precisely in our mainnet-readiness notes.

Any feedback on the confidentiality design (CONFIDENTIALITY.md in the repo) would be very welcome.

Thank you,
Jesús — DecFreedom

## BNB Hack builders group (Telegram: https://t.me/+MhiOLT0YUnlmNWFk)

Hi all. Zama track entry from DecFreedom, live on BSC testnet: Confidential Signals.

Analysts publish signals whose entry / stop / target stay FHE-encrypted; paying followers decrypt them; everyone else sees only the outcome, settled on-chain against Chainlink and verified with the Zama KMS proof. First verifiable track record built from signals nobody could front-run.

Demo: https://cybersecureaid.github.io/decfreedom-confidential-signals/
Repo + docs: https://github.com/CyberSecureAID/decfreedom-confidential-signals

Happy to test other teams' demos and swap feedback.
