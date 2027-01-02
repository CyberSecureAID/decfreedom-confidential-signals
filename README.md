# Confidential Signals — verifiable trading track records without revealing the strategy

**BNB Chain Privacy Hackathon · Zama track (Confidential Onchain Finance) · BSC testnet**

[![CI](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/main.yml/badge.svg)](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/main.yml) [![E2E](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/e2e.yml/badge.svg)](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/e2e.yml) [![Slither](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/slither.yml/badge.svg)](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/slither.yml) [![Keeper](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/keeper-loop.yml/badge.svg)](https://github.com/CyberSecureAID/decfreedom-confidential-signals/actions/workflows/keeper-loop.yml) ![Tests](https://img.shields.io/badge/tests-20%20passing-2ebd85) ![Solidity](https://img.shields.io/badge/solidity-0.8.27-363636) ![FHEVM](https://img.shields.io/badge/Zama%20FHEVM-0.14-E8B84B) ![License](https://img.shields.io/badge/license-BSD--3--Clause--Clear-blue)


> **Live demo:** https://cybersecureaid.github.io/decfreedom-confidential-signals/ · **Docs:** [CONFIDENTIALITY.md](CONFIDENTIALITY.md) · [SECURITY.md](SECURITY.md)
>
> Status: deployed on BSC testnet and exercised end to end with the real Zama relayer and KMS (encrypt → publish → user-decrypt → poke → seal → KMS public decryption → on-chain proof verification). 20/20 tests, Slither clean, CI on every push, permissionless keeper running every 10 minutes. Demo video on [YouTube](https://youtu.be/4MYJE0pYPtg) and below; X thread pending. Built by [DecFreedom](https://decfreedom.com) with AI assistance (Claude); product direction, review and operation by the DecFreedom team.

<video src="https://github.com/CyberSecureAID/decfreedom-confidential-signals/raw/main/docs/demo.mp4" controls muted playsinline width="100%"></video>

▶ **Watch the demo (95 s):** [YouTube](https://youtu.be/4MYJE0pYPtg) · [docs/demo.mp4](docs/demo.mp4) · **Live app:** https://cybersecureaid.github.io/decfreedom-confidential-signals/

![Confidential Signals: encrypted levels, denied decryption, daily score with real settlements, verified outcomes](docs/demo.gif)

*A 95-second walkthrough of the live app on BSC testnet: public signals whose entry, stop and target stay encrypted, a denied decryption attempt, the confidential Follow and on-chain Settlement, the Verify tab linking each outcome to its finalize transaction, and the 6-month verified track record of the two demo analysts.*

## Judge's path (3 minutes)

1. Open the **[live demo](https://cybersecureaid.github.io/decfreedom-confidential-signals/)** → *Track record*. Every signal shows its three levels as encrypted dots; nobody without a paid subscription can read them, including us.
2. *Verify* tab → each verified outcome links to its `finalize` transaction on BscScan. That transaction carries the KMS cleartext and signatures; the contract reverted unless `FHE.checkSignatures` accepted them.
3. Same tab → every contract address links to its **Sourcify full match** (source = bytecode on chain).
4. Want to publish one yourself? *Publish* tab, MetaMask on BSC testnet, levels are encrypted in your browser with the Zama SDK before the transaction is sent; *Follow* tab lets you pay in confidential cUSDt and decrypt.
5. Read [CONFIDENTIALITY.md](CONFIDENTIALITY.md) (what is encrypted, who decrypts, trust model) and [SECURITY.md](SECURITY.md) (self-review with two findings fixed before launch).

## The problem

Trading-signal services ask you to trust a screenshot. Publishing a signal on a public chain would make it verifiable, but it would also give the strategy away for free: anyone could read the entry, stop and target the moment they are posted.

## What this does

An analyst publishes a signal whose **entry, stop and target are FHE-encrypted** with the Zama Protocol. Only paying followers can decrypt them. When the signal expires, the contract settles it **on the encrypted levels against a public price feed** and publishes only the outcome (win / loss / not filled / invalid; a filled signal that expires between its levels is closed at the last price), verified on-chain with the KMS public-decryption proof.

The result is a track record anyone can audit, built from signals nobody but the subscribers could read.

| | Public | Encrypted (FHE) |
|---|---|---|
| Who, which pair, long/short, when, expiry | ✅ | |
| Entry / stop / target | | ✅ analyst + paying followers only |
| Whether a follower actually paid | | ✅ (ERC-7984 confidential fee) |
| Fill / target / stop state during the signal | | ✅ contract-only |
| Final outcome and the analyst's score | ✅ (KMS-verified) | |

## How it works

1. **Publish** — the analyst encrypts the three levels in the browser (`@fhevm/sdk`) and calls `publishSignal`. The contract checks consistency on encrypted data (`stop < entry < target` for a long) and stores an encrypted `valid` flag.
2. **Subscribe** — a follower pays the monthly fee in an ERC-7984 confidential token. The contract records `paid = (transferred == fee)` as an encrypted boolean. Unpaid subscriptions never revert in a way that leaks a balance; they simply decrypt to zeros.
3. **View** — `viewSignal` returns `FHE.select(paid, level, 0)` handles to the follower. The selection happens on ciphertexts, so the chain never shows which case applied.
4. **Poke** — anyone (keeper, follower, analyst) can call `poke`; the contract reads the price feed and updates encrypted `filled / hitTarget / hitStop` flags using the price range since the last poke. Stop beats target inside one range (conservative).
5. **Seal & finalize** — after expiry (or earlier, by the analyst) `seal` computes the encrypted outcome and makes it publicly decryptable; `finalize` verifies the KMS signatures with `FHE.checkSignatures` and updates the analyst's public score.

## Live on BSC testnet (chain id 97)

| Contract | Address |
|---|---|
| ConfidentialSignals | [`0x2420bf707c22bfbe7f962c13c24fa70ab0ae36f1`](https://testnet.bscscan.com/address/0x2420bf707c22bfbe7f962c13c24fa70ab0ae36f1#code) · [Sourcify](https://repo.sourcify.dev/97/0x2420bf707c22bfbe7f962c13c24fa70ab0ae36f1) |
| ConfidentialUSDTest (ERC-7984, faucet) | [`0xdc2b671847154bfc1a744b0b8f96fbae237c5927`](https://testnet.bscscan.com/address/0xdc2b671847154bfc1a744b0b8f96fbae237c5927) |
| Chainlink feeds (BNB, BTC, ETH / USD) | `0x2514…7526`, `0x5741…515C`, `0x143d…8BA7` |
| Keeper-mirrored spot feeds (BNB, BTC, ETH, SOL / USDT) | see `deployments.bscTestnet.json` |

Previous deployments: `0x0820…79ad` (v2) was retired on Dec 28 after live settlements showed a semantic gap (a filled signal expiring between its levels was reported *Not filled*; it is now closed at the last price, see SECURITY.md F-10). `0xf27d…a2d9` (v1) was retired after the self-review. Both stay verified on BscScan; their full lifecycle runs are kept below for reference.

**Settlement rule.** *Win* = target touched before stop, or expired filled on the profitable side of the entry. *Loss* = stop touched (stop and target in the same price range count as a loss), or expired filled on the losing side of, or exactly at, the entry. *Not filled* = the price never touched the entry. *Invalid* = inconsistent levels. All of it is computed on ciphertexts; the public sees only the result.

First real settlements on v3 (Dec 28, 2026), all sealed and finalized by the permissionless keeper with the KMS proof: #0 BNB/USD long **Loss**, #1 BTC/USD short **Win**, #2 ETH/USD long **Loss**, #3 SOL/USDT short **Win**. The finalize transactions are listed in the app's *Verify* tab and indexed by the Goldsky subgraph.

Full lifecycle recorded on testnet by `scripts/smoke.mjs` on the v1 deployment (signal #2, about one minute end to end; identical flow on v3):

```
publishSignal  0x9409e073c41b0e09d8f08a564efcc38d2d12e8bf01501e27a3203c4e7eafe33e  (3 encrypted inputs, 963k gas)
poke           0x1925a64bfc1623d4aa09cd992a03862dee34bf503aa67ba29ce564d78708ab73  (entry touched, encrypted)
poke           0x7b0db03b747bd19a67f433d602f1a8851699479da70861cda4641521ebdc40cd  (target touched, encrypted)
seal           0xa77f751f9aefa175f349464cb33d218af3cb7ba3b1294b0da137d6499935c6e0  (outcome made publicly decryptable)
finalize       0x927a17a2d97be461502b4fa4f6aa6e9c4413283b8c5d94171b73d9de85a89739  (KMS signatures verified on-chain → Win)
```

## Repository

```
contracts/ConfidentialSignals.sol      main contract (Zama FHEVM, ERC-7984 payments, Chainlink-style feeds)
contracts/mocks/ConfidentialUSDTest.sol ERC-7984 test token with faucet (testnet only)
contracts/mocks/MockPriceFeed.sol       owner-settable feed used for the DEMO/USD pair and tests
test/ConfidentialSignals.ts            20 end-to-end tests on the FHEVM mock (fill, win, loss, invalid, ACL, proofs, oracle snapshot, renewals)
scripts/keeper.mjs                      permissionless keeper (GitHub Actions, every 10 min): feeds, pokes, seals, finalizes
CONFIDENTIALITY.md                      what stays encrypted, who can decrypt, trust model, limits
SECURITY.md                             self-review: findings, fixes, gas, mainnet checklist
scripts/deploy.ts                       deployment to BSC testnet
scripts/smoke.mjs                       end-to-end run against the live testnet (relayer + KMS)
web/                                    dApp (Vite + viem + @fhevm/sdk): analyst, follower, keeper and public track record
```

## Run the tests

```bash
npm install
SOLC_LOCAL=1 npx hardhat test     # SOLC_LOCAL uses the bundled solcjs; omit it to download solc
```

## Deploy to BSC testnet

```bash
cp .env.example .env               # deployer key, RPC, owner address
SOLC_LOCAL=1 npx hardhat run scripts/deploy.ts --network bscTestnet
```

Zama host contracts on BSC testnet are resolved automatically by `ZamaMultiChainConfig` (chain id 97).

## The demo analysts (no performance claim)

Both analysts on the testnet board are operated by the team; they exist to exercise the protocol, not to sell a strategy.

- **Atlas** (deployer wallet): hand-published signals at the exact feed price.
- **Orion** (keeper wallet, `scripts/analyst.mjs`, GitHub Actions twice a day): a transparent rule-based method, documented so anyone can judge it. Direction = 24 h momentum on Binance spot (last close vs the 24 h mean). Entry = exact Chainlink price at publish. Stop = 1 × ATR(1 h, 24 bars) against; target = 1.5 × ATR in favour (reward:risk 1.5, break-even at a 40 % hit rate). Duration 24 h. Pairs: BNB/USD plus the strongest trend among BTC/USD, ETH/USD, SOL/USDT.

Every outcome is still settled on ciphertexts and verified with the KMS proof; the method only decides what gets encrypted.

## Mainnet readiness

| Item | Status |
|---|---|
| Host-chain config | `ZamaMultiChainConfig` resolves Zama's ACL / Executor / KMS by `block.chainid`; BSC mainnet (56) is already in the table. No code change to go to mainnet. |
| **Mainnet pre-deployment (done)** | Zama has announced BNB Smart Chain **mainnet for Q1 2027**; today its host contracts (ACL, executor, KMS verifier) have no code yet at the mainnet addresses that `ZamaMultiChainConfig` already carries. We pre-deployed the same bytecode there anyway, verified: [`0xf27ddc3676421ddc776212a9b2182bd2c511a2d9`](https://bscscan.com/address/0xf27ddc3676421ddc776212a9b2182bd2c511a2d9#code), wired to the real Chainlink BNB/BTC/ETH feeds, **publishing paused**, ownership offered to the DecFreedom wallet. Total cost 0.00048 BNB. Nothing encrypted can run there until Zama activates mainnet; the point is that no code change, only `unpause`, separates testnet from mainnet. Operating it will also need a Zama mainnet relayer key and protocol fees in ZAMA. Details in `deployments.bsc.json`. |
| Price feeds | Chainlink aggregators per pair via `setFeed`; each signal snapshots its feed, so changing a feed later never affects open signals. |
| Payment token | Any ERC-7984 token (constructor argument). The testnet deployment uses a one-click faucet mock (`ConfidentialUSDTest`) to keep the judge's path to three clicks; Zama's official `cUSDCMock` on BSC testnet (`0xbD875FBC6048461f703691793049Da082CeF9e78`, an ERC-7984 wrapper of a mintable USDCMock) is a drop-in: `PAYMENT_TOKEN=0xbD87… npx hardhat run scripts/deploy.ts --network bscTestnet`. On mainnet, Zama's cUSDT/cUSDC. |
| Gas (measured on BSC testnet) | publish ≈ 963k · poke ≈ 480k · seal ≈ 675k · finalize ≈ 393k · subscribe ≈ 350k |
| HCU budget | `poke` uses 4 comparisons and ~10 boolean ops on `euint64`/`ebool`; far below the per-transaction HCU limit. |
| Live end-to-end scripts | `scripts/smoke.mjs` (analyst: register → encrypt → publish → decrypt own levels → poke → seal → KMS public decrypt → finalize) and `scripts/follower-smoke.mjs` (fresh wallet: faucet → operator → subscribe → decrypt the paid flag → viewSignal → decrypt the three levels), both against the real BSC testnet relayer and KMS. Last run Dec 28, 2026: all steps green. |
| Front-end quality | Lighthouse (built app, preview data): accessibility **100**, SEO **100**, best practices **96**, performance **91** desktop / 75 mobile (4× CPU throttle, 23 live charts). Zama SDK + WASM load only on the first wallet action. Browser E2E (desktop + phone, no horizontal overflow, clean console) runs in CI. |
| Event indexing | Goldsky instant subgraph of every contract event (`indexer/goldsky/`, public GraphQL endpoint). The app reads pokes and finalize proofs from it and falls back to RPC logs. |
| Keeper | Permissionless; any party can run `scripts/keeper.mjs`. Reference deployment: GitHub Actions every 10 min. |
| Open items before real value | `maxStaleness` per feed (SECURITY.md F-7); third-party audit; multi-sig owner. |

## Trust model

- **Price feed**: a Chainlink-style aggregator per pair, chosen by the contract owner. It supplies public prices and learns nothing about the levels.
- **Owner**: registers pairs/feeds and can pause publishing. Cannot read levels and cannot forge outcomes.
- **Zama KMS**: decrypts the sealed outcome; the contract accepts it only with valid KMS signatures.
- **Known limitation**: pokes sample the feed, so a fill and a target hit inside the same sample are both counted (documented in `_advance`). A mainnet deployment pairs the contract with a keeper poking on every feed update.

## License

MIT
