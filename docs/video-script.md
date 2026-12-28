# Confidential Signals — 3-minute pitch (voice-over script)

Read at a calm, natural pace. Each paragraph is about one minute (roughly 140 words).
Record the three paragraphs as three separate audio clips if that is easier; small pauses between sentences are welcome.

---

## Paragraph 1 — The problem and the idea (0:00 – 1:00)

Every trading-signal service runs on trust. If an analyst posts a signal in public, it gets copied the second it appears, so nobody publishes real ones. If they keep it private, in a Telegram group or behind a paywall, their track record is just screenshots that nobody can verify. Verifiable and confidential have always been mutually exclusive.

Confidential Signals, by DecFreedom, ends that trade-off. It is a live application on BNB Smart Chain testnet, built with the Zama Protocol. An analyst publishes a signal whose entry, stop and target are encrypted with fully homomorphic encryption, right in the browser, before anything leaves the device. Only followers who pay can decrypt them. Everyone else sees that a signal exists, when it was published, and later, whether it won or lost. The strategy itself never becomes public. Not to us, not to the keeper, not even to the contract owner.

## Paragraph 2 — How it works, end to end (1:00 – 2:00)

Here is the full lifecycle, all of it on-chain. The analyst registers with a monthly fee. When they publish, the contract checks that the levels are consistent, stop below entry below target for a long, directly on the ciphertexts, and stores only the encrypted handles. A follower subscribes by paying with a confidential ERC-7984 token, so even the payment amount is private, and receives per-user decryption rights through the Zama access-control list.

While the signal is open, anyone can poke it with the Chainlink price. The contract updates three encrypted flags: filled, target hit, stop hit. At expiry, it computes the encrypted outcome, including a mark-to-market close if the trade is still open, and makes only that one byte publicly decryptable. The result is finalized on-chain exclusively when the Zama KMS signatures verify. A permissionless keeper, running on GitHub Actions, does all of this automatically, every ten minutes.

## Paragraph 3 — What you can verify today, and where this goes (2:00 – 3:00)

Everything you just saw is live and auditable. Every contract is verified on BscScan and Sourcify. The Verify tab links each outcome to the exact finalize transaction that carried the KMS proof, so you can check it yourself without trusting us. The repository ships twenty end-to-end tests on the FHEVM mock, a written confidentiality design that states what stays encrypted and who can decrypt it, and a security self-review where we found and fixed real issues before launch, including one found with live settlements.

Mainnet readiness is built in: the Zama configuration resolves BNB Chain mainnet by chain id, price feeds are Chainlink, and any confidential token works for payments. Confidential Signals is the confidential layer of DecFreedom, a non-custodial crypto platform already live on BNB Smart Chain. This is how its Signals and Track Record features will ship: verifiable, and private by construction. Thank you.

---

Word count: about 150 / 150 / 165. Total read time at a natural pace: 2:50 – 3:00.
