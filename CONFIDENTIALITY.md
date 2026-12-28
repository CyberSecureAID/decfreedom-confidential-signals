# Confidentiality design

This document answers the two questions a reviewer should ask of any confidential application:
**what stays encrypted, and who can decrypt it.** It also states the trust model and the known limits.

## 1. Data classification

| Data | Where it lives | Visibility | Who can decrypt |
|---|---|---|---|
| Analyst name, fee, counters (wins, losses, unfilled, invalid) | plaintext storage | public | everyone |
| Signal metadata: analyst, pair, long/short, publishedAt, expiresAt, last settlement price | plaintext storage | public | everyone |
| **Entry, stop, target** of a signal | `euint64` handles | ciphertext | analyst; paying followers (via `viewSignal`); the contract (for FHE ops) |
| **Validity flag** (`stop < entry < target` for a long) | `ebool` | ciphertext | analyst; the contract |
| **Fill / target / stop state** during the window | `ebool` ×3 | ciphertext | the contract only |
| **Encrypted outcome** before finalization | `euint8` | ciphertext → publicly decryptable after `seal` | everyone, through the KMS |
| **Subscription paid flag** | `ebool` | ciphertext | follower; the contract |
| **Subscription fee transfer** | ERC-7984 `euint64` | ciphertext | payer, payee (token ACL) |
| Subscription expiry | plaintext | public | everyone |

Nothing about the levels is ever written in clear to storage, logs or return values. The only clear outputs the
contract produces are the per-signal `Result` (win / loss / not filled / invalid; a filled signal that expires between its levels is closed at the last price) and the derived counters. The comparison of the last price with the encrypted entry happens on ciphertexts too.

## 2. Flows

```mermaid
sequenceDiagram
    autonumber
    participant A as Analyst (browser)
    participant R as Zama relayer / KMS
    participant C as ConfidentialSignals (BSC)
    participant F as Price feed (Chainlink)
    participant S as Follower (browser)
    participant K as Keeper (anyone)

    A->>A: encrypt entry, stop, target with FHE public key (SDK)
    A->>R: input proof (ZK proof of well-formed ciphertexts)
    A->>C: publishSignal(pair, dir, duration, handles, proof)
    C->>C: FHE.fromExternal; valid = (stop<entry<target); allow(analyst)
    Note over C: stores only handles + public metadata

    S->>C: subscribe(analyst) [ERC-7984 confidentialTransferFrom]
    C->>C: paid = FHE.eq(transferred, fee)  (encrypted)
    S->>C: viewSignal(id)
    C->>C: FHE.select(paid, level, 0) ×3; allow(follower)
    S->>R: userDecrypt(handles) with EIP-712 permit
    R-->>S: levels re-encrypted to the follower's transport key

    loop every feed update
        K->>C: poke(id)
        C->>F: latestRoundData()
        C->>C: update filled / hitTarget / hitStop on ciphertexts
    end
    K->>C: seal(id) after expiry (or analyst earlier)
    C->>C: outcome = select(...); makePubliclyDecryptable(outcome)
    K->>R: publicDecrypt(outcome)
    R-->>K: cleartext + KMS signatures
    K->>C: finalize(id, handles, cleartext, proof)
    C->>C: FHE.checkSignatures → Result + counters
```

## 3. Why confidentiality is essential here (not bolted on)

A public track record is only valuable if the strategy behind it is not free to copy. With plaintext levels,
publishing a signal on-chain gives the trade away before any follower pays and lets anyone front-run both the
analyst and the followers. With FHE:

- the **analyst** can prove performance without disclosing a single level, ever;
- the **follower** pays for information that is cryptographically gated, not gated by a web server;
- the **public** gets outcomes that are computed on-chain, from the same encrypted levels, against a public price,
  and verified with KMS signatures, so an analyst cannot cherry-pick or rewrite history;
- a **failed payment** does not revert in a way that leaks the follower's balance: the follower simply receives
  encrypted zeros.

The settlement logic itself (`_advance`, `seal`) is where FHE does real work: comparisons and boolean algebra over
ciphertexts decide fill, target and stop without any party, including the contract owner, seeing the levels.

## 4. Access-control invariants (ACL)

- `publishSignal`: `allowThis` on all handles; `allow(analyst)` on levels and validity.
- `viewSignal`: creates **new** handles with `FHE.select(paid, level, 0)` and allows them to the caller only.
  The original handles are never allowed to followers. A follower therefore cannot learn the levels by reading
  storage, replaying someone else's handle, or calling `viewSignal` without an active subscription.
- `subscribe`: `paid` is allowed to the follower (so they can check their status) and to the contract.
- `seal`: the outcome handle is the only one ever made publicly decryptable.
- Internal flags (`filled`, `hitTarget`, `hitStop`) are allowed to the contract only.

## 5. Trust model

| Party | Can do | Cannot do |
|---|---|---|
| Contract owner | register pairs / feeds, pause publishing, transfer ownership (2-step) | read levels, change outcomes, touch subscriptions |
| Price feed (Chainlink aggregator) | supply public prices | learn anything about levels |
| Keeper (anyone) | poke, seal after expiry, relay KMS proofs | forge a result (proof is verified on-chain), seal early |
| Analyst | publish, close early, decrypt own levels | alter a published level, alter outcomes, see followers' balances |
| Follower | pay, decrypt levels of analysts they pay | decrypt without paying, share a decrypted handle (handles are re-encrypted per user) |
| Zama KMS | decrypt for authorized users; publicly decrypt sealed outcomes | decrypt anything the ACL does not permit |

## 6. Known limits and mitigations

- **Sampling.** Fill and hit detection use the price range between consecutive pokes. If entry and target both
  fall inside the same range we count a fill and a target; if stop and target both fall inside the same range the
  **stop wins** (conservative). A keeper poking on every feed round narrows the window; on mainnet a feed with a
  tight deviation threshold is recommended.
- **Metadata leakage.** Pair, direction and timing are public by design: that is what makes the track record
  auditable. A sophisticated observer could infer rough price areas from the public outcome *after* settlement;
  the exact levels remain encrypted.
- **Early close.** The analyst may seal early. This can only end a signal, never change its levels, and the
  outcome is still computed on the encrypted state.
- **Subscription timing.** Expiry is plaintext so the contract can gate `viewSignal` without decrypting.
- **Testnet feeds.** On BSC testnet we use Chainlink aggregators where available and a keeper-mirrored spot feed
  for pairs Chainlink does not cover on testnet. Mainnet configuration points every pair to Chainlink.
