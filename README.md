# Confidential Signals — verifiable trading track records without revealing the strategy

**BNB Chain Privacy Hackathon · Zama track (Confidential Onchain Finance) · BSC testnet**

> Status: contracts + tests done (15/15 passing). Testnet deployment, frontend, docs and demo video in progress. Built by [DecFreedom](https://decfreedom.com) with AI assistance (Claude); product direction, review and operation by the DecFreedom team.

## The problem

Trading-signal services ask you to trust a screenshot. Publishing a signal on a public chain would make it verifiable, but it would also give the strategy away for free: anyone could read the entry, stop and target the moment they are posted.

## What this does

An analyst publishes a signal whose **entry, stop and target are FHE-encrypted** with the Zama Protocol. Only paying followers can decrypt them. When the signal expires, the contract settles it **on the encrypted levels against a public price feed** and publishes only the outcome (win / loss / not filled / invalid), verified on-chain with the KMS public-decryption proof.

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

## Repository

```
contracts/ConfidentialSignals.sol      main contract (Zama FHEVM, ERC-7984 payments, Chainlink-style feeds)
contracts/mocks/ConfidentialUSDTest.sol ERC-7984 test token with faucet (testnet only)
contracts/mocks/MockPriceFeed.sol       owner-settable feed used for the DEMO/USD pair and tests
test/ConfidentialSignals.ts            15 end-to-end tests on the FHEVM mock (fill, win, loss, invalid, ACL, proofs)
scripts/deploy.ts                       deployment to BSC testnet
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

## Trust model

- **Price feed**: a Chainlink-style aggregator per pair, chosen by the contract owner. It supplies public prices and learns nothing about the levels.
- **Owner**: registers pairs/feeds and can pause publishing. Cannot read levels and cannot forge outcomes.
- **Zama KMS**: decrypts the sealed outcome; the contract accepts it only with valid KMS signatures.
- **Known limitation**: pokes sample the feed, so a fill and a target hit inside the same sample are both counted (documented in `_advance`). A mainnet deployment pairs the contract with a keeper poking on every feed update.

## License

MIT
