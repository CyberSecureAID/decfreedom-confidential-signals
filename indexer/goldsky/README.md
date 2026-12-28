# Goldsky indexer (instant subgraph)

Every event of `ConfidentialSignals` v3 on BSC testnet (`chapel`) is indexed by a Goldsky
no-code subgraph generated from the ABI. The front-end reads pokes and finalize proofs
from it (full history, one request) and falls back to raw RPC logs if it is unreachable.

- Public GraphQL endpoint:
  `https://api.goldsky.com/api/public/project_cmy6tg7cc25ld01tn9nr26ney/subgraphs/confidential-signals-chapel/1.0.0/gn`
- Entities: `signalPublisheds`, `signalPokeds`, `signalSealeds`, `signalFinalizeds`, `analystRegistereds`,
  `subscribeds`, `feedSets`, each with `block_number`, `timestamp_`, `transactionHash_`.

Example:

```graphql
{ signalFinalizeds(orderBy: block_number) { idParam result transactionHash_ block_number } }
```

Redeploy after a contract change (needs `goldsky login` with a project API key):

```bash
goldsky subgraph deploy confidential-signals/1.0.1 --from-abi indexer/goldsky/confidential-signals-subgraph.json
```
