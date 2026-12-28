# Security review

Self-review of `contracts/ConfidentialSignals.sol` performed before the second testnet deployment
(2026-12-27). Method: entry-point enumeration, trust-boundary mapping, source-to-sink reading of every state
transition, then adversarial tests added to the suite. Findings below are ordered by severity; each one is either
fixed in code (with the test that proves it) or accepted with a stated reason.

## Scope

- `ConfidentialSignals.sol` (main contract), `mocks/ConfidentialUSDTest.sol` (test token), `mocks/MockPriceFeed.sol`.
- Dependencies: `@fhevm/solidity` 0.14.x, `@openzeppelin/contracts` 5.x (`Ownable2Step`, `ReentrancyGuard`),
  `@openzeppelin/confidential-contracts` 0.5.x (`IERC7984`).
- Out of scope: the Zama relayer / KMS / coprocessor, Chainlink aggregators, the browser wallet.

## Entry points and trust boundaries

| Function | Caller | Writes | External calls |
|---|---|---|---|
| `setFeed`, `setPublishingPaused`, `transferOwnership` | owner | config | none |
| `registerAnalyst`, `updateAnalyst` | anyone / analyst | analyst record | none |
| `subscribe` | anyone | subscription | ERC-7984 `confidentialTransferFrom` (nonReentrant) |
| `publishSignal` | active analyst | new signal | feed `latestRoundData` (view) |
| `viewSignal` | subscriber / analyst | per-viewer handles | none |
| `poke` | anyone | encrypted flags, lastPrice | feed (view) |
| `seal` | anyone after expiry / analyst | outcome, status | feed (view) |
| `finalize` | anyone | result, counters | `FHE.checkSignatures` (KMS verifier) |

## Static analysis (Slither 0.11.6)

Run on every push by `.github/workflows/slither.yml` (`slither . --config-file slither.config.json`, fails on any
untriaged Low+ result). Baseline on v3: **0 High, 0 Medium untriaged**. Triage of the excluded detectors:

| Detector | Hits | Why it is not a finding here |
|---|---|---|
| `reentrancy-no-eth`, `reentrancy-benign`, `reentrancy-events` | 10 | Every flagged "external call" is `FHE.*` (the Zama coprocessor host contracts, `FHEVMExecutor`/`ACL`), which are trusted system contracts of the protocol and cannot call back. The one real external call, `confidentialTransferFrom` in `subscribe`, is guarded by `nonReentrant` and writes the subscription only after the transfer result is known. |
| `unused-return` | 30 | `FHE.allow*` / `makePubliclyDecryptable` return the handle for chaining; the value is intentionally unused. `latestRoundData` returns five values and the contract uses `answer` and `updatedAt`. |
| `timestamp` | 6 | Subscription expiry and signal expiry are defined in wall-clock time by design; a validator's few-second drift cannot move an outcome, since the price range of a poke is what settles a signal. |

## Findings

### F-10 · Filled signal expiring between its levels was reported *Not filled* — **fixed (v3)**
Found with real settlements on Dec 28: `seal` defaulted the outcome to `NotFilled` whenever neither `hitTarget` nor
`hitStop` was set, even when `filled` was true. A trade that was entered and expired open is not "not filled"; the
track record under-reported both wins and losses and an analyst could hide bad open trades by choosing short windows.
**Fix:** the outcome now closes such a signal at the last settlement price on ciphertexts:
`select(filled, select(inProfit, Win, Loss), NotFilled)` with `inProfit = isLong ? last > entry : last < entry`,
then stop and target overrides as before. Expiring exactly at the entry is a Loss (no free wins). Three tests cover it.
Required a redeploy (contract is not upgradeable by design); v2 history stays on-chain and verified.


### F-1 · Owner could swap the oracle under an open signal — **fixed**
`poke`/`seal` read `feeds[pair]` at call time, so a (compromised) owner could point a pair at a rogue feed and steer
outcomes of signals already published. **Fix:** the feed address is snapshotted into the `Signal` at publish time and
all later reads use `s.feed`. Test: *owner cannot swap the oracle under an open signal*.

### F-2 · Free subscription extension via failed renewals — **fixed**
`subscribe` extended `until` and OR-ed the new `paid` flag with the previous one. A follower who paid once could
renew forever with a failing transfer (`transferred == 0` → `paid=false`, but `OR(true,false)=true`) and keep
access. **Fix:** the latest payment decides (`s.paid = paid`). Trade-off: an early renewal with insufficient balance
loses access until the follower renews with funds. Test: *a renewal that does not pay replaces the paid flag*.

### F-3 · Unbounded analyst name — **fixed (low)**
No length bound on `name`; only a self-inflicted gas cost, but it also bloats UI. **Fix:** 1..48 bytes.

### F-4 · Forged or mismatched decryption proof — **verified safe**
`finalize` requires `handles[0] == outcome handle`, calls `FHE.checkSignatures` (reverts on bad KMS signatures),
then range-checks the cleartext. Test: *finalize rejects a mismatched handle or a forged proof*.

### F-5 · Level leakage through ACL — **verified safe**
Followers never receive the original handles; `viewSignal` creates `FHE.select(paid, level, 0)` handles and allows
only those to `msg.sender`. Strangers cannot decrypt the originals (test: *strangers cannot view*), and unpaid
subscribers decrypt zeros (test: *follower with insufficient balance … zeros*).

### F-6 · Settlement ordering inside one price range — **accepted, documented**
When entry, target and stop all fall inside the range between two pokes, the contract counts fill + stop (stop beats
target). This is conservative for the analyst and documented in `CONFIDENTIALITY.md` §6. A keeper poking on every
feed round minimises the window. Test: *stop and target in the same range ⇒ Loss*.

### F-7 · Stale feed — **accepted on testnet, flagged for mainnet**
`poke` rejects a feed round older than `publishedAt`, but does not enforce a maximum staleness. On mainnet, add a
`maxStaleness` per pair (Chainlink heartbeat + margin) before accepting a round.

### F-8 · Reentrancy / external calls — **verified safe**
The only external state-changing call is the ERC-7984 transfer inside `subscribe`, guarded by `nonReentrant` and
performed before storage writes that depend on it are read again. Feed calls are `view`.

### F-9 · Analyst griefing — **accepted by design**
An analyst can close early (`seal`) or publish many signals; both only affect their own public record. Publishing
is bounded by gas and can be paused by the owner in an emergency.

## Gas (BSC testnet, measured)

| Operation | Gas |
|---|---|
| `publishSignal` (3 encrypted inputs + validity check) | ≈ 963k |
| `poke` | ≈ 480k |
| `seal` | ≈ 675k |
| `finalize` (KMS signature check) | ≈ 393k |
| `subscribe` (ERC-7984 transfer + eq) | ≈ 350k (local) |

## Mainnet readiness checklist

- [x] OpenZeppelin `Ownable2Step` + `ReentrancyGuard`
- [x] Per-signal oracle snapshot
- [x] KMS proof verified on-chain
- [x] 20 tests incl. adversarial cases; Slither in CI; CI on every push
- [ ] `maxStaleness` per feed (F-7)
- [ ] Third-party audit before handling real value
- [ ] Mainnet addresses: Zama host contracts resolve by `block.chainid` (`ZamaMultiChainConfig`); feeds via `setFeed`
