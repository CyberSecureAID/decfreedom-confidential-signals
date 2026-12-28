// Goldsky instant subgraph of the contract's events (see indexer/goldsky/README.md).
// Used as the fast path for history; callers fall back to RPC logs when it fails.
export const GOLDSKY_URL = 'https://api.goldsky.com/api/public/project_cmy6tg7cc25ld01tn9nr26ney/subgraphs/confidential-signals-chapel/1.0.0/gn';

type Poked = { idParam: string; price: string; updatedAt: string };
type Finalized = { idParam: string; result: number; transactionHash_: `0x${string}`; block_number: string };

export async function fetchIndexed(): Promise<{ pokes: Poked[]; finalized: Finalized[]; block: number } | undefined> {
  const q = `{ _meta { block { number } } signalPokeds(first: 1000, orderBy: block_number) { idParam price updatedAt } signalFinalizeds(first: 1000, orderBy: block_number) { idParam result transactionHash_ block_number } }`;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(GOLDSKY_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q }), signal: ctrl.signal });
    const j = await r.json();
    if (!j?.data) return undefined;
    return { pokes: j.data.signalPokeds, finalized: j.data.signalFinalizeds, block: Number(j.data._meta.block.number) };
  } catch { return undefined; } finally { clearTimeout(t); }
}
