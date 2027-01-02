// Fuentes self-hosted (antes desde Google Fonts, que se rompia sin red en renders/videos)
import '@fontsource/chakra-petch/600.css';
import '@fontsource/chakra-petch/700.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import './style.css';
import { mountBackdrop } from './backdrop';
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  keccak256,
  toHex,
  formatUnits,
  parseUnits,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  type EIP1193Provider,
} from 'viem';
import { bscTestnet } from 'viem/chains';
import deployments from '../../deployments.bscTestnet.json';
import { signalsAbi, tokenAbi, feedAbi } from './abi';
// The Zama SDK (and its WASM) is loaded only when a wallet action needs it, keeping first paint light.
// After a new deployment the hashed chunk name changes; a page loaded before it would 404 on the lazy import.
// Reload once in that case instead of failing the action.
const fhe = () => import('./fhe').catch((e) => {
  if (/dynamically imported module|Loading chunk|import\(\)/i.test(String(e?.message)) && sessionStorage.getItem('cs-reloaded') !== '1') { sessionStorage.setItem('cs-reloaded', '1'); location.reload(); }
  throw new Error(t('The app was updated while this page was open. Reload the page and try again.'));
});
window.addEventListener('load', () => sessionStorage.removeItem('cs-reloaded'));
import { fetchIndexed, GOLDSKY_URL } from './indexer';
import { tradeState } from './chart';
import { t, lang, setLang } from './i18n';
import { chartSVG, candlesFor, bindCharts, onChartData, hasMarket, fmtP, sourceOfChart } from './chart';
import { DEC_TRACKS, type DecTrack, type DecTrade } from './track-dec';
import { startTour, endTour, tourActive } from './tour';

mountBackdrop();

// ------------------------------------------------------------------ config
const CFG = deployments as {
  ConfidentialSignals: Address;
  PaymentToken: Address;
  DemoFeed: Address;
  pairs: Record<string, Address>;
};
const SIGNALS = CFG.ConfidentialSignals;
const TOKEN = CFG.PaymentToken;
const PAIR_NAMES: Record<Hex, string> = {};
for (const name of Object.keys(CFG.pairs)) PAIR_NAMES[keccak256(toHex(name))] = name;
const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const EXPLORER = 'https://testnet.bscscan.com';
const RESULT = ['Pending', 'Win', 'Loss', 'Not filled', 'Invalid'] as const;
const BASE = import.meta.env.BASE_URL;
const PHOTOS: Record<string, string> = { '0x4b38ab60f87184bedcdeae098555e13674632b44': `${BASE}analysts/atlas.webp`, '0x0a5a3da48f17f371a9afcb2e38adca97b6da23c5': `${BASE}analysts/forge.webp` };
const COIN_LOGOS: Record<string, string> = {
  // Logos locales (paquete cryptocurrency-icons). Antes colgaban de coingecko: se rompian sin red
  // (en renders/videos) y dependian de un tercero. Ahora viajan con la app.
  BNB: `${BASE}coins/bnb.svg`,
  BTC: `${BASE}coins/btc.svg`,
  ETH: `${BASE}coins/eth.svg`,
  SOL: `${BASE}coins/sol.svg`,
  DOT: `${BASE}coins/dot.svg`,
  LINK: `${BASE}coins/link.svg`,
};
const sourceOf = (pair: string) => (pair === 'DEMO/USD' ? 'Demo feed' : pair.endsWith('/USDT') ? 'Spot mirror (keeper, 10 min)' : 'Chainlink');
const HIDDEN_PAIRS = new Set(['BNB/USDT', 'BTC/USDT', 'ETH/USDT']); // mirrors kept on-chain, Chainlink pairs preferred in the UI
const visiblePairs = () => Object.keys(CFG.pairs).filter((p) => !HIDDEN_PAIRS.has(p));
const DECFREEDOM = 'https://decfreedom.com';
type Tab = 'signals' | 'track' | 'analyst' | 'follower' | 'keeper' | 'verify';
const TABS: Record<Tab, string> = { signals: 'Signals', track: 'Track record', analyst: 'Publish', follower: 'Follow', keeper: 'Settlement', verify: 'Verify' };
const ZAMA = { acl: '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36', executor: '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08', kms: '0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB', inputVerifier: '0xDd378841F0125656b97818d9d371e1027Df4c424' };
const pokes: Record<string, [number, number][]> = {};

// ------------------------------------------------------------------ state
type Signal = {
  id: bigint; analyst: Address; pair: Hex; isLong: boolean; publishedAt: number; expiresAt: number;
  lastPrice: bigint; status: number; result: number; outcomeHandle: Hex;
};
type Analyst = {
  address: Address; name: string; fee: bigint; active: boolean;
  published: number; wins: number; losses: number; notFilled: number; invalid: number;
};
const S = {
  tab: ((['signals', 'track', 'analyst', 'follower', 'keeper', 'verify'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'signals') as Tab),
  q: '',
  proofs: {} as Record<string, { tx: Hex; block: bigint; result: number }>,
  account: undefined as Address | undefined,
  chainId: undefined as number | undefined,
  hasWallet: typeof (window as unknown as { ethereum?: unknown }).ethereum !== 'undefined',
  signals: [] as Signal[],
  analysts: [] as Analyst[],
  owner: undefined as Address | undefined,
  feedOwner: undefined as Address | undefined,
  clear: {} as Record<string, { entry: bigint; stop: bigint; target: bigint }>,
  subs: {} as Record<string, { until: number; paid?: boolean }>,
  balance: undefined as bigint | undefined,
  busy: '' as string,
  toast: undefined as { m: string; k: 'ok' | 'err' | 'info' } | undefined,
  log: [] as { t: string; m: string; k?: 'ok' | 'err' }[],
  form: { pair: Object.keys(CFG.pairs).includes('BNB/USD') ? 'BNB/USD' : 'DEMO/USD', isLong: true, entry: '', stop: '', target: '', hours: '24', stopPct: false, targetPct: false },
  ddOpen: false,
  keepScroll: 0,
  needFaucet: false,
  faucetClaimed: undefined as boolean | undefined,
  acctMenu: false,
  feedPrice: {} as Record<string, number>,
  reg: { name: '', fee: '10' },
  demoPrice: '',
  openAnalyst: undefined as Address | undefined,
  loaded: false,
  welcome: localStorage.getItem('cs-welcome') !== '1',
  walletHelp: false,
  entered: false,
  indexer: undefined as 'goldsky' | 'rpc' | undefined,
  cipher: undefined as { sig: Signal; handles: [Hex, Hex, Hex] } | undefined,
  dayModal: undefined as string | undefined,
  dayTip: undefined as string | undefined,
};

const publicClient: PublicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
let wallet: WalletClient | undefined;
const eth = () => (window as unknown as { ethereum?: EIP1193Provider }).ethereum;

// ------------------------------------------------------------------ helpers
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const price = (p: bigint) => (Number(p) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 4 });
const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const ago = (ts: number) => { const d = Math.max(0, Math.floor(Date.now() / 1000 - ts)); return d < 3600 ? `${Math.floor(d / 60)} ${t('min ago')}` : d < 86400 ? `${Math.floor(d / 3600)} ${t('h ago')}` : `${Math.floor(d / 86400)} ${t('d ago')}`; };
const hms = (d: number) => { d = Math.max(0, d); const h = Math.floor(d / 3600), m = Math.floor((d % 3600) / 60), sec = d % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`; };
const compact = () => matchMedia('(max-width: 480px)').matches;
const left = (ts: number) => { const d = ts - Math.floor(Date.now() / 1000); if (d <= 0) return t('expired'); if (compact()) return d < 3600 ? `${Math.floor(d / 60)}m` : d < 86400 ? `${Math.floor(d / 3600)}h` : `${Math.floor(d / 86400)}d`; return d < 3600 ? `${Math.floor(d / 60)} ${t('min left')}` : d < 86400 ? `${Math.floor(d / 3600)} ${t('h left')}` : `${Math.floor(d / 86400)} ${t('d left')}`; };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const onChain = () => S.chainId === bscTestnet.id;
const log = (m: string, k?: 'ok' | 'err') => { S.log.unshift({ t: new Date().toLocaleTimeString('en-GB'), m, k }); S.log = S.log.slice(0, 60); };
let toastTimer: number | undefined;
const toast = (m: string, k: 'ok' | 'err' | 'info' = 'info') => {
  S.toast = { m, k }; render();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { S.toast = undefined; render(); }, k === 'err' ? 9000 : 4500);
};
const fail = (e: unknown) => {
  const raw = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message ?? String(e);
  const msg = raw.split('\n')[0].slice(0, 220);
  log(msg, 'err'); toast(msg, 'err');
};
async function run(label: string, fn: () => Promise<void>) {
  if (S.busy) return;
  S.busy = label; render();
  try { await fn(); } catch (e) { fail(e); } finally { S.busy = ''; render(); }
}
async function tx(hash: Hex, label: string) {
  log(`${label}: ${short(hash)} … waiting for confirmation`); render();
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted`);
  log(`${label} confirmed (block ${r.blockNumber})`, 'ok'); toast(`${label} confirmed`, 'ok');
}

// ------------------------------------------------------------------ wallet
async function detectWallet() {
  const e = eth();
  if (!e) return;
  wallet = createWalletClient({ chain: bscTestnet, transport: custom(e) });
  try {
    const [acc] = await wallet.getAddresses(); // eth_accounts: silent, no popup
    if (acc && localStorage.getItem('cs-disconnected') !== '1') S.account = acc;
    S.chainId = await wallet.getChainId();
  } catch { /* ignore */ }
  const p = e as unknown as { on?: (ev: string, cb: (x: unknown) => void) => void };
  if (typeof p.on === 'function') {
    // Must be called as a method: MetaMask's provider relies on `this`.
    p.on('accountsChanged', (accs) => { S.account = (accs as Address[])[0]; S.clear = {}; S.subs = {}; void refresh(); });
    p.on('chainChanged', (id) => { S.chainId = Number(id as string); render(); });
  }
}

async function connect() {
  const e = eth();
  if (!e) { S.walletHelp = true; render(); return; }
  wallet = createWalletClient({ chain: bscTestnet, transport: custom(e) });
  localStorage.removeItem('cs-disconnected');
  const [acc] = await wallet.requestAddresses();
  S.account = acc;
  S.chainId = await wallet.getChainId();
  if (!onChain()) await switchNetwork();
  log(`Connected ${short(acc)}`, 'ok');
  await refresh();
}

async function switchNetwork() {
  if (!wallet) return;
  try { await wallet.switchChain({ id: bscTestnet.id }); } catch { await wallet.addChain({ chain: bscTestnet }); }
  S.chainId = await wallet.getChainId();
}

function w(): WalletClient {
  if (!wallet || !S.account) throw new Error('Connect your wallet first');
  if (!onChain()) throw new Error('Switch MetaMask to BNB Smart Chain Testnet');
  return wallet;
}

// ------------------------------------------------------------------ reads
const C = { address: SIGNALS, abi: signalsAbi } as const;

async function refresh() {
  const [count, aCount, owner] = await Promise.all([
    publicClient.readContract({ ...C, functionName: 'signalCount' }),
    publicClient.readContract({ ...C, functionName: 'analystCount' }),
    publicClient.readContract({ ...C, functionName: 'owner' }),
  ]);
  S.owner = owner;
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
  const raws = ids.length ? await publicClient.multicall({ contracts: ids.map((id) => ({ ...C, functionName: 'getSignal', args: [id] })), allowFailure: false }) : [];
  S.signals = raws.map((r, i) => {
    const [analyst, pair, isLong, publishedAt, expiresAt, lastPrice, status, result, outcomeHandle] = r as unknown as [Address, Hex, boolean, number, number, bigint, number, number, Hex, Address];
    return { id: ids[i], analyst, pair, isLong, publishedAt: Number(publishedAt), expiresAt: Number(expiresAt), lastPrice, status, result, outcomeHandle };
  }).reverse().filter((x) => PAIR_NAMES[x.pair] !== 'DEMO/USD');

  const addrs = Number(aCount) ? ((await publicClient.multicall({ contracts: Array.from({ length: Number(aCount) }, (_, i) => ({ ...C, functionName: 'analystList', args: [BigInt(i)] })), allowFailure: false })) as Address[]) : [];
  const infos = addrs.length ? ((await publicClient.multicall({ contracts: addrs.map((a) => ({ ...C, functionName: 'analysts', args: [a] })), allowFailure: false })) as unknown as [string, bigint, boolean, number, number, number, number, number][]) : [];
  S.analysts = infos.map((x, i) => {
    const mine = S.signals.filter((sg) => same(sg.analyst, addrs[i]));
    const cnt = (r: number) => mine.filter((sg) => sg.status === 2 && sg.result === r).length;
    return { address: addrs[i], name: x[0], fee: x[1], active: x[2], published: mine.length, wins: cnt(1), losses: cnt(2), notFilled: cnt(3), invalid: cnt(4) };
  });

  if (S.account && S.analysts.length) {
    const subs = (await publicClient.multicall({ contracts: S.analysts.map((a) => ({ ...C, functionName: 'subscriptionOf', args: [S.account!, a.address] })), allowFailure: false })) as unknown as [number, Hex][];
    S.analysts.forEach((a, i) => { S.subs[a.address.toLowerCase()] = { until: Number(subs[i][0]), paid: S.subs[a.address.toLowerCase()]?.paid }; });
    try { S.faucetClaimed = ((await publicClient.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'lastFaucet', args: [S.account] })) as bigint) > 0n; } catch { S.faucetClaimed = undefined; }
  }
  if (S.account) S.balance = await publicClient.getBalance({ address: S.account }).catch(() => undefined);
  try {
    const entries = Object.entries(CFG.pairs);
    const rows = await publicClient.multicall({ contracts: entries.map(([, f]) => ({ address: f, abi: feedAbi, functionName: 'latestRoundData' })), allowFailure: true });
    rows.forEach((r, i) => { if (r.status === 'success') S.feedPrice[entries[i][0]] = Number((r.result as readonly [bigint, bigint, bigint, bigint, bigint])[1]) / 1e8; });
  } catch { /* ignore */ }
  try { S.feedOwner = await publicClient.readContract({ address: CFG.DemoFeed, abi: feedAbi, functionName: 'owner' }); } catch { /* ignore */ }
  try {
    const latest = S.signals.slice().sort((a, b) => b.publishedAt - a.publishedAt)[0];
    if (latest && S.cipher?.sig.id !== latest.id) {
      const h = (await publicClient.readContract({ ...C, functionName: 'getSignalHandles', args: [latest.id] })) as unknown as readonly [Hex, Hex, Hex];
      S.cipher = { sig: latest, handles: [h[0], h[1], h[2]] };
    }
  } catch { /* cipher card falls back to the outcome handle */ }
  S.loaded = true;
  if (PREVIEW) applyPreview();
  render();
  if (!PREVIEW) void loadPokes();
}

// ------------------------------------------------------------------ preview mode (?preview=1)
// Illustrative data rendered in the browser only, for screenshots and promotional material.
// Nothing is written on-chain and nothing is persisted. A badge marks it on screen.
const PREVIEW = new URLSearchParams(location.search).get('preview') === '1';
function applyPreview() {
  const now = Math.floor(Date.now() / 1000);
  // Cada analista demo opera UNA sola moneda: la misma de su track record verificado.
  // DOT/USD y LINK/USD no estan en CFG.pairs (son solo demo): se registran aqui para que
  // nombre, logo y velas resuelvan igual que cualquier par on-chain.
  const DEMO = [
    { an: '0x4B38AB60F87184beDCdEaE098555E13674632B44' as Address, name: 'Atlas', pair: 'DOT/USD', px: 0.556 },
    { an: '0x0a5a3da48F17F371A9afCb2E38adca97B6DA23c5' as Address, name: 'Orion', pair: 'LINK/USD', px: 7.52 },
  ];
  for (const { pair } of DEMO) PAIR_NAMES[keccak256(toHex(pair))] = pair;
  // historial de liquidadas: [dias atras, long?, result 1=win 2=loss 3=no ejecutada]
  const plan: [number, boolean, number][] = [
    [21, true, 1], [20, false, 2], [19, true, 2], [18, true, 1], [17, false, 1], [16, true, 3], [15, false, 2], [14, true, 1], [13, true, 2], [12, false, 1],
    [11, true, 2], [10, false, 1], [9, false, 2], [8, true, 1], [7, false, 2], [6, true, 1], [5, false, 2], [4, true, 1], [3, true, 2], [2, false, 1],
  ];
  const signals: Signal[] = [];
  const analysts: Analyst[] = [];
  let idc = 100;
  DEMO.forEach(({ an, name, pair, px }, k) => {
    const ph = keccak256(toHex(pair));
    const settled: Signal[] = plan.map(([d, isLong, result], i) => {
      const published = now - d * 86400 - ((i * 3600) % 20000);
      const lp = px * (1 + (((i + k) % 5) - 2) * 0.006);
      return { id: BigInt(idc++), analyst: an, pair: ph, isLong, publishedAt: published, expiresAt: published + 36 * 3600, lastPrice: BigInt(Math.round(lp * 1e8)), status: 2, result, outcomeHandle: ('0x' + 'ab'.repeat(32)) as Hex };
    });
    const openId = BigInt(201 + k);
    const openSig: Signal = { id: openId, analyst: an, pair: ph, isLong: true, publishedAt: now - 2 * 3600, expiresAt: now + 46 * 3600, lastPrice: BigInt(Math.round(px * 1e8)), status: 0, result: 0, outcomeHandle: ('0x' + '00'.repeat(32)) as Hex };
    S.clear[openId.toString()] = { entry: BigInt(Math.round(px * 0.995 * 1e8)), stop: BigInt(Math.round(px * 0.985 * 1e8)), target: BigInt(Math.round(px * 1.03 * 1e8)) };
    signals.push(openSig, ...settled.reverse());
    const wins = settled.filter((x) => x.result === 1).length, losses = settled.filter((x) => x.result === 2).length, nf = settled.filter((x) => x.result === 3).length;
    analysts.push({ address: an, name, fee: 10_000_000n, active: true, published: settled.length + 1, wins, losses, notFilled: nf, invalid: 0 });
  });
  S.signals = signals;
  S.analysts = analysts;
  if (S.account) for (const { an } of DEMO) S.subs[an.toLowerCase()] = { until: now + 20 * 86400, paid: true };
}

async function loadPokes() {
  // Price path recorded on-chain by pokes, and finalize proofs. Fast path: the Goldsky subgraph
  // (full history in one request). Fallback: raw RPC logs over the last ~12k blocks.
  try {
    let logs: { args: { id: bigint; price: bigint; updatedAt: bigint } }[] = [];
    let fin: { args: { id: bigint; result: number }; transactionHash: Hex; blockNumber: bigint }[] = [];
    const ix = await fetchIndexed();
    if (ix) {
      S.indexer = 'goldsky';
      logs = ix.pokes.map((p) => ({ args: { id: BigInt(p.idParam), price: BigInt(p.price), updatedAt: BigInt(p.updatedAt) } }));
      fin = ix.finalized.map((f) => ({ args: { id: BigInt(f.idParam), result: Number(f.result) }, transactionHash: f.transactionHash_, blockNumber: BigInt(f.block_number) }));
    } else {
      S.indexer = 'rpc';
      const latest = await publicClient.getBlockNumber();
      const CHUNK = 2000n, N = 6n;
      const ranges = Array.from({ length: Number(N) }, (_, i) => ({ fromBlock: latest - CHUNK * BigInt(i + 1) + 1n, toBlock: latest - CHUNK * BigInt(i) }));
      logs = (await Promise.all(ranges.map((r) => publicClient.getContractEvents({ ...C, eventName: 'SignalPoked', ...r }).catch(() => [])))).flat() as typeof logs;
      fin = (await Promise.all(ranges.map((r) => publicClient.getContractEvents({ ...C, eventName: 'SignalFinalized', ...r }).catch(() => [])))).flat() as typeof fin;
    }
    for (const l of fin) { const { id, result } = l.args; S.proofs[id.toString()] = { tx: l.transactionHash, block: l.blockNumber, result: Number(result) }; }
    const byId: Record<string, [number, number][]> = {};
    for (const l of logs) {
      const { id, price: pr, updatedAt } = l.args;
      (byId[id.toString()] ??= []).push([Number(updatedAt), Number(pr) / 1e8]);
    }
    for (const s of S.signals) {
      const arr = byId[s.id.toString()] ?? [];
      pokes[s.id.toString()] = [[s.publishedAt, arr.length ? arr[0][1] : Number(s.lastPrice) / 1e8], ...arr, [Math.min(s.expiresAt, Math.floor(Date.now() / 1000)), Number(s.lastPrice) / 1e8]];
    }
    render();
  } catch { /* optional */ }
}

const me = () => (S.account ? S.analysts.find((a) => same(a.address, S.account)) : undefined);
const subOf = (a: Address) => S.subs[a.toLowerCase()];
const subActive = (a: Address) => { const s = subOf(a); return !!s && s.until * 1000 > Date.now(); };

// ------------------------------------------------------------------ actions
async function register() {
  const wc = w();
  if (!S.reg.name.trim()) throw new Error('Choose a public name');
  const hash = await wc.writeContract({ ...C, functionName: 'registerAnalyst', args: [S.reg.name.trim(), parseUnits(S.reg.fee || '0', 6)], account: S.account!, chain: bscTestnet });
  await tx(hash, 'Register analyst');
  await refresh();
}

// Resolves stop/target to a price: absolute, or a percent away from the entry on the correct side.
function resolved(f: typeof S.form, k: 'stop' | 'target'): number | undefined {
  const entry = parseFloat(f.entry), v = parseFloat(f[k]);
  if (!(v > 0)) return undefined;
  const pct = k === 'stop' ? f.stopPct : f.targetPct;
  if (!pct) return v;
  if (!(entry > 0)) return undefined;
  const away = (k === 'stop') === f.isLong ? -1 : 1; // long: stop below, target above; short: reversed
  return entry * (1 + (away * v) / 100);
}

async function publish() {
  const wc = w();
  const f = S.form;
  const toP = (v: string) => BigInt(Math.round(parseFloat(v) * 1e8));
  const sp = resolved(f, 'stop'), tp = resolved(f, 'target');
  const [entry, stop, target] = [toP(f.entry), sp ? toP(String(sp)) : 0n, tp ? toP(String(tp)) : 0n];
  if (![entry, stop, target].every((x) => x > 0n)) throw new Error('Enter entry, stop and target');
  const okOrder = f.isLong ? stop < entry && entry < target : target < entry && entry < stop;
  if (!okOrder) throw new Error(f.isLong ? 'Long: stop < entry < target' : 'Short: target < entry < stop');
  toast('Encrypting the three levels in your browser (FHE)…');
  const { handles, inputProof } = await (await fhe()).encryptUint64s(publicClient, SIGNALS, S.account!, [entry, stop, target]);
  log('Levels encrypted locally; only ciphertext handles leave the browser', 'ok');
  const duration = Math.round(parseFloat(f.hours || '24') * 3600);
  const hash = await wc.writeContract({ ...C, functionName: 'publishSignal', args: [keccak256(toHex(f.pair)), f.isLong, duration, handles[0], handles[1], handles[2], inputProof], account: S.account!, chain: bscTestnet });
  await tx(hash, 'Publish signal');
  S.form.entry = S.form.stop = S.form.target = '';
  await refresh();
  S.tab = 'track'; render();
}

async function faucet() {
  const wc = w();
  const hash = await wc.writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'faucet', account: S.account!, chain: bscTestnet });
  await tx(hash, 'Faucet: 1,000 cUSDt');
}

const ZERO32 = '0x' + '0'.repeat(64);
// The test token's balance is encrypted, so the cheap and reliable check is whether this wallet ever claimed the
// faucet (a balance handle also exists after a failed 0-amount payment, so it proves nothing).
async function hasTokens(): Promise<boolean> {
  const last = (await publicClient.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'lastFaucet', args: [S.account!] })) as bigint;
  return last > 0n;
}
async function subscribe(analyst: Address) {
  const wc = w();
  if (!(await hasTokens())) { S.needFaucet = true; render(); throw new Error(t('This wallet has never claimed cUSDt. Press Faucet · 1,000 cUSDt (top right) first, wait for the confirmation, then Renew.')); }
  const until = Math.floor(Date.now() / 1000) + 3600;
  const h1 = await wc.writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'setOperator', args: [SIGNALS, until], account: S.account!, chain: bscTestnet });
  await tx(h1, 'Allow payment (1 h)');
  const h2 = await wc.writeContract({ ...C, functionName: 'subscribe', args: [analyst], account: S.account!, chain: bscTestnet });
  await tx(h2, 'Subscribe');
  await refresh();
  toast(t('Checking the encrypted payment flag (one signature)…'));
  await checkPaid(analyst);
}

async function disconnect() {
  const p = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
  try { await p?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] } as never); } catch { /* not supported by every wallet */ }
  localStorage.setItem('cs-disconnected', '1');
  S.account = undefined; S.acctMenu = false; S.clear = {}; S.subs = {}; S.balance = undefined;
  toast(t('Disconnected. Connect wallet to use another account.'), 'ok');
  render();
}

async function checkPaid(analyst: Address) {
  const wc = w();
  const [, paidHandle] = await publicClient.readContract({ ...C, functionName: 'subscriptionOf', args: [S.account!, analyst] });
  const [paid] = await (await fhe()).userDecrypt(publicClient, wc, S.account!, SIGNALS, [paidHandle]);
  S.subs[analyst.toLowerCase()] = { ...S.subs[analyst.toLowerCase()], paid: Boolean(paid) };
  toast(paid ? t('Payment confirmed: your levels will decrypt for you.') : t('Not paid: the wallet had no cUSDt at payment time. Get cUSDt and press Renew.'), paid ? 'ok' : 'err');
  render();
}

async function reveal(sig: Signal) {
  const wc = w();
  let handles: [Hex, Hex, Hex];
  if (same(sig.analyst, S.account)) {
    const h = await publicClient.readContract({ ...C, functionName: 'getSignalHandles', args: [sig.id] });
    handles = [h[0], h[1], h[2]];
  } else {
    if (!subActive(sig.analyst)) throw new Error(t('Subscribe to this analyst first (Follow tab)'));
    if (subOf(sig.analyst)?.paid === false) throw new Error(t('This subscription is not paid: get cUSDt and press Renew in Follow.'));
    const hash = await wc.writeContract({ ...C, functionName: 'viewSignal', args: [sig.id], account: S.account!, chain: bscTestnet });
    await tx(hash, 'Request access');
    const v = await publicClient.readContract({ ...C, functionName: 'viewOf', args: [sig.id, S.account!] });
    handles = [v.entry, v.stop, v.target];
  }
  toast(t('MetaMask will ask for one signature: a Zama decryption permit for this browser only. No gas, no funds move. Once per session.'));
  const [entry, stop, target] = (await (await fhe()).userDecrypt(publicClient, wc, S.account!, SIGNALS, handles)) as bigint[];
  if (entry === 0n) { S.subs[sig.analyst.toLowerCase()] = { ...S.subs[sig.analyst.toLowerCase()], paid: false }; throw new Error(t('Not paid: the wallet had no cUSDt at payment time. Get cUSDt and press Renew in Follow.')); }
  S.clear[sig.id.toString()] = { entry, stop, target };
  S.subs[sig.analyst.toLowerCase()] = { ...S.subs[sig.analyst.toLowerCase()], paid: true };
  toast(t('Levels decrypted for you only'), 'ok');
}

async function poke(id: bigint) {
  const wc = w(); const before = S.signals.find((x) => x.id === id)?.lastPrice;
  await tx(await wc.writeContract({ ...C, functionName: 'poke', args: [id], account: S.account!, chain: bscTestnet }), `Poke #${id}`); await refresh();
  const after = S.signals.find((x) => x.id === id)?.lastPrice;
  toast(after !== undefined && after !== before ? `${t('Price pushed into the signal')}: ${fmtP(Number(after) / 1e8)}` : t('Poked. The feed price had not changed since the last poke, so the encrypted flags stay the same.'), 'ok');
}
async function seal(id: bigint) {
  const wc = w(); const sig = S.signals.find((x) => x.id === id);
  if (sig && sig.expiresAt * 1000 > Date.now() && !same(sig.analyst, S.account)) throw new Error(t('Only the analyst can seal before expiry. Anyone can seal once it has expired.'));
  await tx(await wc.writeContract({ ...C, functionName: 'seal', args: [id], account: S.account!, chain: bscTestnet }), `Seal #${id}`); await refresh();
  toast(t('Sealed: the encrypted outcome is now publicly decryptable. The keeper (or Finalize) will carry the KMS proof on-chain.'), 'ok');
}
async function finalize(sig: Signal) {
  const wc = w();
  toast('Fetching the KMS public decryption and its proof…');
  const d = await (await fhe()).publicDecryptWithProof(publicClient, sig.outcomeHandle);
  log(`KMS says: ${RESULT[Number(d.clear)]}`, 'ok');
  await tx(await wc.writeContract({ ...C, functionName: 'finalize', args: [sig.id, d.handlesList, d.abiEncodedCleartexts, d.decryptionProof], account: S.account!, chain: bscTestnet }), `Finalize #${sig.id} (${RESULT[Number(d.clear)]})`);
  await refresh();
}
async function setDemoPrice() {
  const wc = w();
  const p = BigInt(Math.round(parseFloat(S.demoPrice) * 1e8));
  if (!(p > 0n)) throw new Error('Enter a price');
  await tx(await wc.writeContract({ address: CFG.DemoFeed, abi: feedAbi, functionName: 'setAnswer', args: [p], account: S.account!, chain: bscTestnet }), `DEMO/USD = ${S.demoPrice}`);
  await refresh();
}

// ------------------------------------------------------------------ render
function render() {
  const app = $('#app');
  const m = me();
  S.keepScroll = document.querySelector<HTMLElement>('.day-modal')?.scrollTop ?? 0;
  app.innerHTML = `
    ${topBar()}
    ${hero()}
    ${S.account && onChain() ? starter(m) : ''}
    <nav class="tabs" role="tablist">
      ${(Object.keys(TABS) as Tab[]).map((k) => `<button role="tab" class="tab ${S.tab === k ? 'on' : ''}" data-tab="${k}">${t(TABS[k])}</button>`).join('')}
      <label class="search"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><input data-search value="${esc(S.q)}" placeholder="${t('Search coin or analyst')}" aria-label="${t('Search coin or analyst')}">${S.q ? `<button type="button" class="sx" data-search-clear aria-label="Clear">✕</button>` : ''}</label>
    </nav>
    ${!S.loaded ? `<div class="skel-wrap" aria-busy="true" aria-label="${t('Loading on-chain data…')}"><div class="skel-row"><div class="skel sk-an"></div><div class="skel sk-an"></div></div><div class="skel-grid"><div class="skel sk-sig"></div><div class="skel sk-sig"></div><div class="skel sk-sig"></div></div></div>` : S.tab === 'signals' ? signalsView() : S.tab === 'track' ? trackView() : S.tab === 'analyst' ? analystView(m) : S.tab === 'follower' ? followerView() : S.tab === 'keeper' ? keeperView() : verifyView()}
    <details class="logbox"><summary>${t('Activity log')} <span class="muted">(${S.log.length})</span></summary>
      <div class="log">${S.log.map((l) => `<div class="${l.k ?? ''}"><span class="t">${l.t}</span>${esc(l.m)}</div>`).join('') || `<div class="muted">${t('Nothing yet')}</div>`}</div></details>
    ${footer()}
    ${S.welcome ? welcome() : ''}
    ${S.walletHelp ? walletHelp() : ''}
    ${S.dayModal ? dayModalView() : ''}
    ${PREVIEW ? '<div class="preview-badge">Illustrative data · preview mode</div>' : ''}
    ${S.toast ? `<div class="toast ${S.toast.k}">${esc(S.toast.m)}</div>` : ''}
    ${S.busy ? `<div class="busy"><span class="spin"></span>${esc(S.busy)}…</div>` : ''}`;
  bind();
}

function walletPill() {
  if (!S.account) return `<button class="btn solid" data-act="connect">${t('Connect wallet')}</button>`;
  const net = onChain()
    ? `<span class="pill"><span class="dot"></span>BSC Testnet${S.balance !== undefined ? ` · ${(Number(S.balance) / 1e18).toFixed(3)} tBNB` : ''}</span>`
    : `<button class="pill warn" data-act="switch" title="Click to switch"><span class="dot"></span>${t('Wrong network · switch')}</button>`;
  const fox = `<img class="mm" src="${BASE}metamask.svg" alt="MetaMask" width="16" height="16">`;
  const paidSubs = Object.entries(S.subs).filter(([, v]) => v.paid && v.until * 1000 > Date.now());
  const days = paidSubs.length ? Math.max(0, Math.ceil((Math.max(...paidSubs.map(([, v]) => v.until)) - Date.now() / 1000) / 86400)) : undefined;
  const label = days !== undefined ? `<b class="days">${days}d</b>…${S.account.slice(-4)}` : short(S.account);
  return `${net}<span class="acct-wrap" data-acct><button class="pill acct" data-acct-toggle title="${S.account}${days !== undefined ? ` · ${days} ${t('days of subscription left')}` : ''}" aria-expanded="${S.acctMenu}">${fox}${label}</button>
    ${S.acctMenu ? `<div class="acct-menu">
      <div class="am-row"><span class="muted">${t('Account')}</span><span class="mono">${short(S.account)}</span></div>
      ${days !== undefined ? `<div class="am-row"><span class="muted">${t('Subscription')}</span><span class="up">${days} ${t('days left')}</span></div>` : ''}
      <div class="am-row"><span class="muted">${t('Network')}</span><span>${onChain() ? 'BSC Testnet' : t('Wrong network')}</span></div>
      <button class="btn ghost sm" data-copy-acct>${t('Copy address')}</button>
      <button class="btn ghost sm" data-disconnect>${t('Disconnect')}</button>
    </div>` : ''}</span>`;
}

function footer() {
  return `<footer class="ft">
    <div class="ft-grid">
      <div class="ft-brand"><img src="${BASE}logo-v2.png" alt="DecFreedom" width="44" height="37"><div><b>Confidential Signals</b><p>${t('Confidential Signals is the confidential layer of DecFreedom, a non-custodial crypto platform on BNB Smart Chain. Built for the BNB Privacy Hackathon, Zama track.')}</p></div></div>
      <div><h3>${t('Verify on-chain')}</h3>
        <a class="mono" href="${EXPLORER}/address/${SIGNALS}" target="_blank" rel="noopener">${t('Contract')} · ${short(SIGNALS)}</a>
        <a class="mono" href="${EXPLORER}/address/${TOKEN}" target="_blank" rel="noopener">${t('Payment token (ERC-7984)')} · ${short(TOKEN)}</a>
        <a class="mono" href="${EXPLORER}/address/${CFG.DemoFeed}" target="_blank" rel="noopener">${t('Demo feed')} · ${short(CFG.DemoFeed)}</a></div>
      <div><h3>${t('Product')}</h3>
        <a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals" target="_blank" rel="noopener">${t('Source code & docs')}</a>
        <a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals/blob/main/CONFIDENTIALITY.md" target="_blank" rel="noopener">${t('Confidentiality design')}</a>
        <a href="${DECFREEDOM}" target="_blank" rel="noopener">${t('DecFreedom platform')}</a>
        <a href="${DECFREEDOM}/signals.html" target="_blank" rel="noopener">${t('Live Signals on DecFreedom')}</a></div>
      <div><h3>${t('Built with')}</h3>
        <a href="https://www.zama.ai" target="_blank" rel="noopener">Zama Protocol · FHEVM</a>
        <a href="https://www.bnbchain.org" target="_blank" rel="noopener">BNB Smart Chain</a>
        <a href="https://chain.link" target="_blank" rel="noopener">Chainlink Data Feeds</a>
        <a href="https://docs.openzeppelin.com/confidential-contracts" target="_blank" rel="noopener">OpenZeppelin ERC-7984</a></div>
    </div>
    <div class="ft-bottom"><span>© ${new Date().getFullYear()} DecFreedom · ${t('Testnet only. Test tokens have no value.')}</span>
      <span class="lang"><span class="muted">${t('Language')}</span> <button class="${lang === 'en' ? 'on' : ''}" data-lang="en">EN</button><button class="${lang === 'es' ? 'on' : ''}" data-lang="es">ES</button></span></div>
  </footer>`;
}

function topBar() {
  return `<header class="top">
    <a class="brand" href="#track" data-tab="track"><img class="logo" src="${BASE}logo-v2.png" alt="DecFreedom" width="40" height="34"><div>Confidential Signals<small><span class="lg">by DecFreedom · BNB Smart Chain testnet · Zama FHE</span><span class="sh">by DecFreedom · BSC testnet</span></small></div></a>
    <span class="sp"></span>
    ${walletPill()}
    <button class="btn ghost sm" data-act="refresh" title="Refresh" ${S.busy ? 'disabled' : ''}>↻</button>
    <button class="btn ghost sm" data-help title="${t('Help')}">?</button>
  </header>`;
}

function hero() {
  const settled = S.analysts.reduce((n, a) => n + a.wins + a.losses, 0);
  const wins = S.analysts.reduce((n, a) => n + a.wins, 0);
  return `<section class="hero">
    <div>
      <h1>${t('Verifiable track records, <em>without revealing the strategy</em>.')}</h1>
      <p>${t('Analysts publish signals whose entry, stop and target are encrypted with fully homomorphic encryption. Only paying followers can decrypt them. The contract settles each signal on the encrypted levels against a Chainlink price and publishes only the outcome, verified by the Zama KMS.')}</p>
    </div>
    ${cipherCard()}
  </section>
  <section class="facts">
    <div class="fact"><b data-n="${S.signals.length}">${S.signals.length}</b><span>${t('signals on-chain')}</span></div>
    <div class="fact"><b data-n="${S.analysts.length}">${S.analysts.length}</b><span>${t('analysts')}</span></div>
    <div class="fact"><b ${settled ? `data-n="${Math.round((wins / settled) * 100)}" data-suffix="%"` : ''}>${settled ? Math.round((wins / settled) * 100) + '%' : '—'}</b><span>${t('hit rate (settled)')}</span></div>
    <div class="fact"><b>0</b><span>${t('levels ever revealed publicly')}</span></div>
  </section>`;
}

// ---- signature piece: a real signal whose levels are shown as living ciphertext.
// Hovering "tries" to decrypt and is denied: the product idea as an image.
function cipherCard() {
  const c = S.cipher;
  const sig = c?.sig ?? S.signals.slice().sort((a, b) => b.publishedAt - a.publishedAt)[0];
  const pair = sig ? (PAIR_NAMES[sig.pair] ?? '') : 'BNB/USD';
  const handles = c?.handles ?? [sig?.outcomeHandle ?? '0x', '0x', '0x'];
  const an = sig ? S.analysts.find((a) => same(a.address, sig.analyst)) : undefined;
  const row = (k: string, h: string) => `<div class="cf-row"><span class="cf-k">${t(k)}</span><code class="cf-v" data-h="${h}">${'·'.repeat(14)}</code></div>`;
  return `<div class="cipher" data-cipher tabindex="0" aria-label="${t('Encrypted levels of the latest signal')}">
    <i class="cf-tex" style="background-image:url(${BASE}card-texture.webp)"></i>
    <div class="cf-top"><div class="pair">${sig ? coinLogo(pair) : ''}<b>${esc(pair)}</b>${sig ? `<span class="${sig.isLong ? 'up' : 'down'}">${sig.isLong ? t('LONG') : t('SHORT')}</span><span class="muted mono">#${sig.id}</span>` : ''}</div><span class="tag lock">FHE · euint64</span></div>
    <div class="cf-who muted">${an ? `${esc(an.name)} · ` : ''}${sig ? ago(sig.publishedAt) : ''}</div>
    <div class="cf-rows">${row('Entry', handles[0])}${row('Stop', handles[1])}${row('Target', handles[2])}</div>
    <div class="cf-foot"><div class="cf-bar"><i></i></div><span class="cf-msg">${matchMedia('(hover: none)').matches ? t('Tap to try to decrypt') : t('Hover to try to decrypt')}</span></div>
  </div>`;
}

let cdTimer: number | undefined;
function mountCountdown() {
  if (cdTimer) { clearInterval(cdTimer); cdTimer = undefined; }
  const els = [...document.querySelectorAll<HTMLElement>('[data-countdown]')].filter((e) => e.dataset.countdown);
  if (!els.length) return;
  cdTimer = window.setInterval(() => { const now = Math.floor(Date.now() / 1000); els.forEach((e) => { e.textContent = hms(Number(e.dataset.countdown) - now); }); }, 1000);
}

let cipherTimer: number | undefined;
function mountCipher() {
  if (cipherTimer) { clearInterval(cipherTimer); cipherTimer = undefined; }
  const root = document.querySelector<HTMLElement>('[data-cipher]');
  if (!root) return;
  const vals = [...root.querySelectorAll<HTMLElement>('.cf-v')];
  const glyph = '0123456789abcdef';
  const pool = (el: HTMLElement) => { const h = (el.dataset.h ?? '').replace(/^0x/, ''); return h.length > 8 ? h : glyph; };
  const chars = vals.map((el) => Array.from({ length: 14 }, (_, i) => pool(el)[(i * 7) % pool(el).length]));
  const paint = () => vals.forEach((el, k) => { el.textContent = chars[k].join(''); });
  let busy = false;
  const tick = () => {
    if (document.hidden || busy) return;
    vals.forEach((el, k) => { const p = pool(el); for (let n = 0; n < 2; n++) { const i = Math.floor(Math.random() * 14); chars[k][i] = p[Math.floor(Math.random() * p.length)]; } });
    paint();
  };
  paint();
  cipherTimer = window.setInterval(tick, 110);
  const msg = root.querySelector<HTMLElement>('.cf-msg')!; const bar = root.querySelector<HTMLElement>('.cf-bar i')!;
  const attempt = () => {
    if (busy) return; busy = true;
    root.classList.add('trying'); root.classList.remove('denied');
    msg.textContent = t('Requesting decryption from the Zama KMS…'); bar.style.width = '0%';
    requestAnimationFrame(() => { bar.style.width = '68%'; });
    window.setTimeout(() => { msg.textContent = t('ACL check: caller has no subscription'); }, 700);
    window.setTimeout(() => {
      root.classList.remove('trying'); root.classList.add('denied'); bar.style.width = '100%';
      msg.textContent = t('Denied · levels stay encrypted');
      vals.forEach((el) => { el.textContent = '████ ████ ████'; });
    }, 1400);
    window.setTimeout(() => { root.classList.remove('denied'); bar.style.width = '0%'; msg.textContent = matchMedia('(hover: none)').matches ? t('Tap to try to decrypt') : t('Hover to try to decrypt'); busy = false; }, 3200);
  };
  root.addEventListener('mouseenter', attempt);
  root.addEventListener('click', attempt);
  root.addEventListener('focus', attempt);
}

function starter(m: Analyst | undefined) {
  const mine = S.signals.filter((s) => same(s.analyst, S.account));
  const anySub = S.analysts.some((a) => subActive(a.address));
  const step = (done: boolean, n: number, title: string, text: string, act: string) =>
    `<div class="step ${done ? 'done' : ''}"><span class="n">${done ? '✓' : n}</span><div><b>${title}</b><p>${text}</p></div>${done || !act ? '' : `<button class="btn sm" data-tab="${act}">${t('Go')}</button>`}</div>`;
  return `<section class="starter">
    <div class="steps-row">
      ${step(true, 1, t('Wallet connected'), `${short(S.account!)} ${t('on BSC testnet')}`, '')}
      ${step(!!m, 2, m ? `${t('Registered as')} ${esc(m.name)}` : t('Register as analyst'), m ? `${m.published} ${t('signals published')}` : t('Public name + monthly fee. One transaction.'), 'analyst')}
      ${step(mine.length > 0, 3, t('Publish a confidential signal'), t('Entry, stop and target are encrypted in your browser.'), 'analyst')}
      ${step(anySub, 4, t('Follow an analyst'), t('Pay in confidential cUSDt and decrypt their levels.'), 'follower')}
    </div>
  </section>`;
}

function welcome() {
  return `<div class="wl-bg"><div class="wl">
    <div class="wl-bar"><button class="xbtn" data-tutorial>${t('Guided tour')}</button><button class="xbtn" data-welcome-close aria-label="Close">✕</button></div>
    <img class="wl-logo" src="${BASE}logo-v2.png" alt="DecFreedom" width="64" height="54">
    <h2>${t('Trading signals you can verify, that nobody can copy.')}</h2>
    <p>${t('An analyst publishes a signal with its entry, stop and target <b>encrypted</b>. Followers who pay can decrypt it. When it expires, the contract checks the result against the Chainlink price <b>on the encrypted data</b> and publishes only win or loss. Everything runs on BNB Smart Chain testnet with test money.')}</p>
    <details class="wl-what"><summary>${t('What is a signal?')}</summary><p>${t('A signal is a trade idea with three prices: where to <b>enter</b>, where to cut the loss (<b>stop</b>) and where to take profit (<b>target</b>). Example: BNB long, enter at 850, stop 820, target 900. If the price reaches 900 before 820, the signal wins.')}</p></details>
    <div class="wl-roles">
      <button class="wl-role" data-welcome="analyst"><b>${t("I'm an analyst")}</b><span>${t('Register and publish an encrypted signal')}</span></button>
      <button class="wl-role" data-welcome="follower"><b>${t("I'm a follower")}</b><span>${t("Subscribe and decrypt an analyst's levels")}</span></button>
      <button class="wl-role" data-welcome="track"><b>${t('Just looking')}</b><span>${t('See the public track record')}</span></button>
    </div>
    <p class="wl-foot">${t('Built by DecFreedom on the Zama Protocol · BNB Privacy Hackathon')} · <button class="linkbtn" data-lang="${lang === 'en' ? 'es' : 'en'}">${lang === 'en' ? t('Spanish') : t('English')}</button></p>
  </div></div>`;
}

function walletHelp() {
  const url = location.origin + location.pathname;
  const bare = url.replace(/^https?:\/\//, '');
  return `<div class="wl-bg" data-wh-bg><div class="wl wl-help">
    <div class="wl-bar"><span></span><button class="xbtn" data-wh-close aria-label="Close">✕</button></div>
    <h2>${t('Open this page inside your wallet')}</h2>
    <p>${t('A phone browser cannot talk to a wallet app directly. Open Confidential Signals from the browser built into MetaMask or Trust Wallet and tap Connect wallet there. Each button below opens this page in that app.')}</p>
    <div class="wl-roles wh-links">
      <a class="wl-role" href="https://metamask.app.link/dapp/${bare}" rel="noopener"><b>${t('Open in MetaMask')}</b><span>${t('Opens this page in the MetaMask browser')}</span></a>
      <a class="wl-role" href="https://link.trustwallet.com/open_url?coin_id=20000714&url=${encodeURIComponent(url)}" rel="noopener"><b>${t('Open in Trust Wallet')}</b><span>${t('Opens this page in the Trust Wallet browser')}</span></a>
      <button class="wl-role" data-copy-link><b>${t('Copy link')}</b><span>${t('Paste it in the Browser tab of any wallet app')}</span></button>
    </div>
    <ol class="wh-steps"><li>${t('Open MetaMask or Trust Wallet on your phone.')}</li><li>${t('Tap the Browser tab (bottom bar in MetaMask, Discover in Trust Wallet).')}</li><li>${t('Paste the link and open it.')}</li><li>${t('Tap Connect wallet and switch to BNB Smart Chain testnet when asked.')}</li><li>${t('Gas on testnet is free:')} <a href="https://www.bnbchain.org/en/testnet-faucet" target="_blank" rel="noopener">${t('official BNB testnet faucet')}</a>.</li></ol>
    <p class="wl-foot">${t('On a computer, install the MetaMask extension from')} <a href="https://metamask.io/download/" target="_blank" rel="noopener">metamask.io</a>.</p>
  </div></div>`;
}

// one-time entrance: staggered cards and counting numbers (never repeated on re-render)
function enterOnce() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll<HTMLElement>('#app .sig, #app .an, #app .card, #app .fact').forEach((el, i) => { el.style.setProperty('--i', String(Math.min(i, 14))); el.classList.add('enter'); });
  document.querySelectorAll<HTMLElement>('.fact b[data-n]').forEach((b) => {
    const n = Number(b.dataset.n), suf = b.dataset.suffix ?? '', t0 = performance.now(), dur = 900;
    const step = (now: number) => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); b.textContent = Math.round(n * e) + suf; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

// ---- custom pair selector (styled, with logos and feed source)
function pairDropdown(cur: string) {
  const groups: [string, string[]][] = [
    ['Chainlink', visiblePairs().filter((p) => p.endsWith('/USD') && p !== 'DEMO/USD')],
    [t('Market'), visiblePairs().filter((p) => p.endsWith('/USDT'))],
  ];
  if (same(S.feedOwner, S.account)) groups.push(['Demo', ['DEMO/USD']]);
  const item = (p: string) => `<button type="button" class="dd-it ${p === cur ? 'on' : ''}" data-pair="${p}">${coinLogo(p)}<b>${esc(p)}</b><span class="mono muted">${S.feedPrice[p] !== undefined ? fmtP(S.feedPrice[p]) : ''}</span></button>`;
  return `<div class="dd ${S.ddOpen ? 'open' : ''}" data-dd>
    <button type="button" class="dd-btn" data-dd-toggle aria-haspopup="listbox" aria-expanded="${S.ddOpen}">${coinLogo(cur)}<b>${esc(cur)}</b><svg class="dd-caret" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    ${S.ddOpen ? `<div class="dd-menu" role="listbox">${groups.filter((g) => g[1].length).map(([g, ps]) => `<div class="dd-g">${g}</div>${ps.map(item).join('')}`).join('')}
      <div class="dd-note">${t('Another pair? Any Chainlink feed can be registered by the contract owner; on mainnet that is every major market.')}</div></div>` : ''}
  </div>`;
}

// ---- signal card
function levelsBlock(s: Signal) {
  const c = S.clear[s.id.toString()];
  if (c) return `<div class="lv clear"><span><i>${t('Entry')}</i>${price(c.entry)}</span><span><i>${t('Stop')}</i><b class="down">${price(c.stop)}</b></span><span><i>${t('Target')}</i><b class="up">${price(c.target)}</b></span></div>`;
  return `<div class="lv"><span><i>${t('Entry')}</i>●●●●</span><span><i>${t('Stop')}</i>●●●●</span><span><i>${t('Target')}</i>●●●●</span><em>${t('FHE-encrypted')}</em></div>`;
}
function chartBlock(s: Signal) {
  const pair = PAIR_NAMES[s.pair] ?? '';
  const c = S.clear[s.id.toString()];
  const pk = pokes[s.id.toString()] ?? [];
  if (!hasMarket(pair) && pk.length < 4) return '';
  const candles = candlesFor(pair, s.publishedAt, s.expiresAt, pk);
  const lv = c && c.entry > 0n ? { entry: Number(c.entry) / 1e8, stop: Number(c.stop) / 1e8, target: Number(c.target) / 1e8 } : undefined;
  const src = sourceOfChart(pair);
  const label = src === 'market' ? `${pair.split('/')[0]}/USDT · Binance` : src === 'gecko' ? `${pair.split('/')[0]} · CoinGecko` : src === 'pokes' ? t('on-chain pokes') : '';
  return `<div class="chart">${chartSVG(s.id.toString(), candles, lv, s.isLong, s.publishedAt, s.expiresAt, Number(s.lastPrice) / 1e8, label)}</div>`;
}
function coinLogo(pair: string) {
  const u = COIN_LOGOS[pair.split('/')[0]];
  const sym = pair.split('/')[0];
  return u ? `<img class="coin" src="${u}" alt="" width="22" height="22" loading="eager" decoding="async" onerror="this.outerHTML='<span class=&quot;coin demo&quot;>${esc(sym.slice(0, 1))}</span>'">` : `<span class="coin demo">${esc(sym.slice(0, 1) || 'D')}</span>`;
}
function photo(a: { address: Address; name: string }, size = 40) {
  const src = PHOTOS[a.address.toLowerCase()];
  return src ? `<img class="av" src="${src}" alt="" width="${size}" height="${size}">` : `<div class="av">${esc(a.name.slice(0, 1).toUpperCase())}</div>`;
}
function timeline(s: Signal) {
  const expired = s.expiresAt * 1000 < Date.now();
  const steps = [
    { t: t('Published'), d: true, sub: when(s.publishedAt) },
    { t: t('Open'), d: s.status > 0 || expired, sub: s.status === 0 && !expired ? left(s.expiresAt) : t('window closed') },
    { t: t('Sealed'), d: s.status >= 1, sub: s.status >= 1 ? t('outcome → public') : t('after expiry') },
    { t: t('Verified'), d: s.status === 2, sub: s.status === 2 ? t(RESULT[s.result]) : t('KMS proof') },
  ];
  const cur = steps.findIndex((y) => !y.d);
  return `<ol class="tl">${steps.map((x, i) => `<li class="${x.d ? 'd' : ''} ${i === cur ? 'cur' : ''}"><b>${x.t}</b><span>${x.sub}</span></li>`).join('')}</ol>`;
}
function badge(s: Signal) {
  if (s.status === 2) return `<span class="tag ${s.result === 1 ? 'win' : s.result === 2 || s.result === 4 ? 'loss' : ''}">${t(RESULT[s.result])}</span>`;
  if (s.status === 1) return `<span class="tag open">${t('Awaiting proof')}</span>`;
  return s.expiresAt * 1000 < Date.now() ? `<span class="tag">${t('Expired')}</span>` : `<span class="tag open">${t('Open')} · ${left(s.expiresAt)}</span>`;
}
function signalCard(s: Signal, actions: string) {
  const an = S.analysts.find((a) => same(a.address, s.analyst));
  const mine = same(s.analyst, S.account);
  return `<article class="sig">
    <header>
      <div class="pair">${coinLogo(PAIR_NAMES[s.pair] ?? '')}<b>${esc(PAIR_NAMES[s.pair] ?? short(s.pair))}</b><span class="${s.isLong ? 'up' : 'down'}">${s.isLong ? t('LONG') : t('SHORT')}</span><span class="muted mono">#${s.id}</span></div>
      ${badge(s)}
    </header>
    <div class="who">${an ? photo(an, 22) : ''}<span>${an ? esc(an.name) : short(s.analyst)}${mine ? ` <span class="tag you">${t('you')}</span>` : ''} · <span class="muted">${ago(s.publishedAt)}</span> </span><span class="src" title="${t('Settlement source')}: ${t(sourceOf(PAIR_NAMES[s.pair] ?? ''))}"><span class="muted">${compact() ? t('Price') : t('Settlement price')}</span> <span class="mono">${fmtP(Number(s.lastPrice) / 1e8)}</span></span></div>
    ${chartBlock(s)}
    ${levelsBlock(s)}
    ${timeline(s)}
    <div class="acts">${actions}${s.status === 2 ? `<a class="btn ghost sm" href="${EXPLORER}/address/${SIGNALS}#events" target="_blank" rel="noopener">${t('on-chain proof ↗')}</a>` : ''}</div>
  </article>`;
}
const decryptBtn = (s: Signal) => (S.account ? `<button class="btn sm ${S.clear[s.id.toString()] ? 'ghost' : ''}" data-act="reveal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>${S.clear[s.id.toString()] ? t('Decrypted') : t('Decrypt levels')}</button>` : '');
const list = (sigs: Signal[], acts: (s: Signal) => string, empty: string) => (sigs.length ? `<div class="sigs">${sigs.map((s) => signalCard(s, acts(s))).join('')}</div>` : `<div class="empty">${empty}</div>`);

// ---- analyst card
function analystCard(a: Analyst, ctx: 'track' | 'follow') {
  const settled = a.wins + a.losses;
  const hit = settled ? Math.round((a.wins / settled) * 100) : 0;
  const tot = settled || 1;
  const sub = subOf(a.address);
  const active = subActive(a.address);
  const mine = same(a.address, S.account);
  return `<article class="an ${active ? 'subbed' : ''}">
    <div class="an-top">
      ${photo(a)}
      <div class="an-id"><b>${esc(a.name)}</b>${mine ? ` <span class="tag you">${t('you')}</span>` : ''}${a.active ? '' : ` <span class="tag">${t('inactive')}</span>`}<div class="muted mono">${short(a.address)}</div></div>
      <div class="an-hit ${settled ? (hit >= 50 ? 'up' : 'down') : 'muted'}">${settled ? hit + '%' : '—'}<small>${t('hit rate')} · ${a.wins}/${settled}</small></div>
    </div>
    <div class="bar" title="${a.wins} ${t('wins')} · ${a.losses} ${t('losses')}">${settled ? `<i class="w" style="width:${(a.wins / tot) * 100}%"></i><i class="l" style="width:${(a.losses / tot) * 100}%"></i>` : `<i class="n" style="width:100%"></i>`}</div>
    <div class="an-grid"><span><b>${a.published}</b>${t('published')}</span><span><b>${settled}</b>${t('settled')}</span><span><b class="up">${a.wins}</b>${t('wins')}</span><span><b class="down">${a.losses}</b>${t('losses')}</span><span><b>${a.notFilled}</b>${t('unfilled')}</span><span><b>${formatUnits(a.fee, 6)}</b>cUSDt / 30 d</span>${a.invalid ? `<span><b class="down">${a.invalid}</b>${t('invalid')}</span>` : ''}</div>
    ${ctx === 'follow' && !mine ? `<div class="acts">
      ${active ? `<span class="tag ${sub?.paid === false ? 'loss' : 'win'}">${t('Subscribed until')} ${when(sub!.until)}${sub?.paid === true ? ` · ${t('paid')}` : sub?.paid === false ? ` · ${t('NOT paid')}` : ''}</span>
        ${sub?.paid === undefined ? `<button class="btn ghost sm" data-act="checkPaid" data-a="${a.address}" ${S.busy ? 'disabled' : ''}>${t('Verify payment')}</button>` : ''}` : ''}
      <button class="btn sm ${active ? 'ghost' : 'solid'}" data-act="subscribe" data-a="${a.address}" ${S.busy || !S.account ? 'disabled' : ''}>${active ? t('Renew') : t('Subscribe')} · ${formatUnits(a.fee, 6)} cUSDt</button>
    </div>` : ''}
    ${ctx === 'track' ? `<div class="acts"><button class="btn ghost sm" data-open="${a.address}">${same(S.openAnalyst, a.address) ? t('Hide history') : t('Signal history')}</button>${!mine && S.account ? `<button class="btn ghost sm" data-tab="follower">${t('Follow')}</button>` : ''}</div>` : ''}
    ${ctx === 'track' && same(S.openAnalyst, a.address) ? list(S.signals.filter((s) => same(s.analyst, a.address)), decryptBtn, t('No signals yet.')) : ''}
  </article>`;
}

// ---- stats card (real on-chain outcomes only)
type DayGroup = { key: string; label: string; wins: Signal[]; losses: Signal[]; net: number; cum: number };
function dayGroups(sigs: Signal[]): DayGroup[] {
  const m = new Map<string, DayGroup>(); let cum = 0;
  for (const s of sigs) {
    const d = new Date(s.expiresAt * 1000); const key = d.toISOString().slice(0, 10);
    let g = m.get(key); if (!g) { g = { key, label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }), wins: [], losses: [], net: 0, cum: 0 }; m.set(key, g); }
    if (s.result === 1) { g.wins.push(s); g.net++; cum++; } else { g.losses.push(s); g.net--; cum--; }
    g.cum = cum;
  }
  return [...m.values()];
}

// Diverging daily bars (wins up, losses down) + cumulative score line.
function scoreSVG(groups: DayGroup[], analyst: Address) {
  const W = 520, H = 156, L = 8, R = 36, T = 12, B = 30;
  const maxUp = Math.max(1, ...groups.map((g) => g.wins.length)), maxDn = Math.max(1, ...groups.map((g) => g.losses.length));
  const lo = -maxDn, hi = maxUp;
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const cums = groups.map((g) => g.cum); const cLo = Math.min(0, ...cums), cHi = Math.max(1, ...cums);
  const YC = (v: number) => T + 4 + (1 - (v - cLo) / (cHi - cLo)) * (H - T - B - 8);
  const n = groups.length; const slot = (W - L - R) / Math.max(n, 6); const bw = Math.max(10, Math.min(34, slot * 0.6));
  const X = (i: number) => L + slot * i + slot / 2;
  const seg = (x: number, v0: number, v1: number, cls: string, k: number) => `<rect x="${(x - bw / 2).toFixed(1)}" y="${Math.min(Y(v0), Y(v1)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(Y(v0) - Y(v1)) - 1.5).toFixed(1)}" rx="2.5" class="seg ${cls}" style="--k:${k}"/>`;
  const bars = groups.map((g, i) => {
    const x = X(i); let parts = '';
    g.wins.forEach((_, k) => { parts += seg(x, k, k + 1, 'w', k); });
    g.losses.forEach((_, k) => { parts += seg(x, -k, -k - 1, 'l', k); });
    return `<g class="sbar" data-day="${g.key}" data-an="${analyst}" tabindex="0" role="button" aria-label="${g.label}: ${g.wins.length} ${t('wins')}, ${g.losses.length} ${t('losses')}"><rect class="hit" x="${(x - slot / 2).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${H - T - B}"/>${parts}<text x="${x.toFixed(1)}" y="${H - 9}" text-anchor="middle" class="ax">${n <= 10 || i % Math.ceil(n / 8) === 0 ? g.label : ''}</text></g>`;
  }).join('');
  const line = groups.map((g, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${YC(g.cum).toFixed(1)}`).join(' ');
  const last = groups[n - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="score">
    <line x1="${L}" x2="${W - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="zero"/>
    ${bars}
    <path d="${line}" class="line"/>${groups.map((g, i) => `<circle cx="${X(i).toFixed(1)}" cy="${YC(g.cum).toFixed(1)}" r="2.6" class="pt"/>`).join('')}
    <text x="${W - R + 5}" y="${(YC(last.cum) + 3.5).toFixed(1)}" class="ax">${last.cum >= 0 ? '+' : ''}${last.cum}</text>
  </svg>`;
}

function statsCard(a: Analyst) {
  const mine = S.signals.filter((s) => same(s.analyst, a.address)).slice().sort((x, y) => x.publishedAt - y.publishedAt);
  const settledSigs = mine.filter((s) => s.status === 2 && (s.result === 1 || s.result === 2)).slice().sort((x, y) => x.expiresAt - y.expiresAt);
  const groups = dayGroups(settledSigs);
  const score = groups.length ? groups[groups.length - 1].cum : 0;
  const open = mine.filter((s) => s.status === 0 && s.expiresAt * 1000 > Date.now());
  const next = open.length ? Math.min(...open.map((s) => s.expiresAt)) : undefined;
  const avgH = mine.length ? Math.round(mine.reduce((n, s) => n + (s.expiresAt - s.publishedAt), 0) / mine.length / 3600) : 0;
  const last = mine.slice().reverse().find((s) => s.status === 2);
  const nextSettle = open.length ? Math.min(...open.map((s) => s.expiresAt)) : undefined;
  const now = Math.floor(Date.now() / 1000);
  const upcoming = open.slice().sort((x, y) => x.expiresAt - y.expiresAt);
  const span = Math.max(3600, (upcoming[upcoming.length - 1]?.expiresAt ?? now + 3600) - now);
  const clusters: { at: number; names: string[] }[] = [];
  for (const sg of upcoming) { const nm = (PAIR_NAMES[sg.pair] ?? '').split('/')[0]; const c = clusters[clusters.length - 1]; if (c && Math.abs(sg.expiresAt - c.at) < span * 0.04) c.names.push(nm); else clusters.push({ at: sg.expiresAt, names: [nm] }); }
  const dots = clusters.map((c, i) => { const x = 12 + ((c.at - now) / span) * 82; const label = c.names.length > 3 ? `${c.names.length} ${t('signals')}` : c.names.join(' · '); return `<div class="tl-dot ${i === 0 ? 'next' : ''} ${x > 70 ? 'al-r' : x < 22 ? 'al-l' : ''}" style="left:${x.toFixed(1)}%" title="${when(c.at)}"><span>${esc(label)}</span><em>${left(c.at)}</em></div>`; }).join('');
  const ghost = `<div class="wait">
    <div class="wait-grid">
      <div class="wait-tile"><b>${open.length}</b><span>${t('open signals')}</span></div>
      <div class="wait-tile gold"><b class="mono" data-countdown="${nextSettle ?? ''}">${nextSettle ? hms(nextSettle - now) : '—'}</b><span>${t('next settlement')}</span></div>
      <div class="wait-tile"><b>10 min</b><span>${t('keeper cadence')}</span></div>
    </div>
    <div class="tl"><div class="tl-line"></div><div class="tl-now">${t('now')}</div>${dots}</div>
    <p class="wait-note">${t('At expiry each signal is sealed on ciphertexts and finalized only with the Zama KMS proof. Wins and losses will appear here as daily bars.')}</p>
  </div>`;
  const svg = groups.length ? scoreSVG(groups, a.address) : ghost;
  const tipG = S.dayTip ? groups.find((g) => g.key === S.dayTip) : undefined;
  const tip = tipG ? `<div class="day-tip"><button class="xbtn sm" data-tip-close aria-label="Close">✕</button><b>${tipG.label}</b><span>${tipG.wins.length + tipG.losses.length} ${t('trades')} · <i class="up">${tipG.wins.length} ${t('wins')}</i> · <i class="down">${tipG.losses.length} ${t('losses')}</i> · ${t('net')} ${tipG.net >= 0 ? '+' : ''}${tipG.net}</span><small>${t('Score after this day')}: ${tipG.cum >= 0 ? '+' : ''}${tipG.cum}</small></div>` : '';
  return `<article class="an stats-card">
    <div class="an-top"><div class="an-id"><b>${t('Score over time')}</b><div class="muted">${groups.length ? t('Each bar is a day: wins up, losses down. Click a bar to open its trades.') : t('+1 per win, −1 per loss, from verified outcomes only')}</div></div>
      <div class="an-hit ${score > 0 ? 'up' : score < 0 ? 'down' : 'muted'}">${score >= 0 ? '+' : ''}${score}<small>${t('net score')}</small></div></div>
    ${svg}${tip}
    <div class="an-stats"><span><b>${open.length}</b>${t('open now')}</span><span><b>${next ? left(next) : '—'}</b>${t('next expiry')}</span><span><b>${avgH} h</b>${t('avg window')}</span><span><b class="${last?.result === 1 ? 'up' : last?.result === 2 ? 'down' : ''}">${last ? t(RESULT[last.result]) : '—'}</b>${t('last result')}</span></div>
  </article>`;
}

// Day modal: the day's bar split into its trades, each linked to its own chart (tree layout).
function tradeMini(s: Signal) {
  const pair = PAIR_NAMES[s.pair] ?? ''; const c = S.clear[s.id.toString()]; const pk = pokes[s.id.toString()] ?? [];
  const candles = candlesFor(pair, s.publishedAt, s.expiresAt, pk);
  const lv = c && c.entry > 0n ? { entry: Number(c.entry) / 1e8, stop: Number(c.stop) / 1e8, target: Number(c.target) / 1e8 } : undefined;
  const chart = candles.length >= 2 ? chartSVG('day-' + s.id.toString(), candles, lv, s.isLong, s.publishedAt, s.expiresAt, Number(s.lastPrice) / 1e8, '') : `<div class="empty small">${t('No price history for this window.')}</div>`;
  return `<div class="tm ${s.result === 1 ? 'w' : 'l'}"><div class="tm-top"><div class="pair">${coinLogo(pair)}<b>${esc(pair)}</b><span class="${s.isLong ? 'up' : 'down'}">${s.isLong ? t('LONG') : t('SHORT')}</span><span class="muted mono">#${s.id}</span></div><span class="tag ${s.result === 1 ? 'win' : 'loss'}">${t(RESULT[s.result])}</span></div>
    <div class="tm-when muted">${when(s.publishedAt)} → ${when(s.expiresAt)}</div>
    <div class="chart">${chart}</div>
    ${lv ? `<div class="tm-lv"><span>E <b>${fmtP(lv.entry)}</b></span><span class="down">S <b>${fmtP(lv.stop)}</b></span><span class="up">T <b>${fmtP(lv.target)}</b></span></div>` : `<div class="tm-lv enc"><span>${t('Entry, stop and target are encrypted; only subscribers and the analyst can draw them.')}</span>${decryptBtn(s)}</div>`}</div>`;
}
function dayModalView() {
  const [an, key] = (S.dayModal ?? '').split('|');
  const sigs = S.signals.filter((s) => same(s.analyst, an as Address) && s.status === 2 && (s.result === 1 || s.result === 2)).sort((x, y) => x.expiresAt - y.expiresAt);
  const g = dayGroups(sigs).find((x) => x.key === key); if (!g) return '';
  const trades = [...g.wins, ...g.losses].sort((x, y) => x.expiresAt - y.expiresAt);
  const rows = trades.slice().reverse(); // latest on top, like a stacked bar
  const tree = rows.map((s, r) => { const side = (trades.length - 1 - r) % 2 === 0 ? 'sl' : 'sr'; return `<div class="tcell ${side}" style="grid-row:${r + 1}">${tradeMini(s)}</div><div class="segc ${s.result === 1 ? 'w' : 'l'} ${side}" style="grid-row:${r + 1}"><i></i></div>`; }).join('');
  const n = trades.length;
  return `<div class="wl-bg" data-dm-bg><div class="wl day-modal">
    <div class="wl-bar"><button class="xbtn" data-dm-close aria-label="Close">✕</button></div>
    <h2>${g.label} · ${n} ${n === 1 ? t('trade') : t('trades')}</h2>
    <p class="muted">${g.wins.length} ${t('wins')} · ${g.losses.length} ${t('losses')} · ${t('net')} ${g.net >= 0 ? '+' : ''}${g.net} · ${t('score after this day')} ${g.cum >= 0 ? '+' : ''}${g.cum}</p>
    <div class="tree">${tree}</div>
    <div class="tree-list">${trades.map(tradeMini).join('')}</div>
  </div></div>`;
}
function bindScore() {
  document.querySelectorAll<HTMLElement>('.sbar').forEach((g) => { g.onclick = () => { const key = g.dataset.day!; if (matchMedia('(max-width: 720px)').matches) { S.dayTip = S.dayTip === key ? undefined : key; } else { S.dayModal = `${g.dataset.an}|${key}`; } render(); }; g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.click(); } }; });
  const tc = document.querySelector<HTMLElement>('[data-tip-close]'); if (tc) tc.onclick = () => { S.dayTip = undefined; render(); };
  const dc = document.querySelector<HTMLElement>('[data-dm-close]'); if (dc) dc.onclick = () => { S.dayModal = undefined; render(); };
  const bg = document.querySelector<HTMLElement>('[data-dm-bg]'); if (bg) bg.onclick = (ev) => { if (ev.target === bg) { S.dayModal = undefined; render(); } };
}

// ---- views
// search: coin (pair base), full pair, analyst name or address prefix
const matchQ = (s: Signal) => { const q = S.q.trim().toLowerCase(); if (!q) return true; const pair = (PAIR_NAMES[s.pair] ?? '').toLowerCase(); const an = S.analysts.find((a) => same(a.address, s.analyst)); return pair.includes(q) || (an?.name.toLowerCase().includes(q) ?? false) || s.analyst.toLowerCase().startsWith(q) || `#${s.id}` === q; };
const matchA = (a: Analyst) => { const q = S.q.trim().toLowerCase(); return !q || a.name.toLowerCase().includes(q) || a.address.toLowerCase().startsWith(q) || S.signals.some((s) => same(s.analyst, a.address) && (PAIR_NAMES[s.pair] ?? '').toLowerCase().includes(q)); };
const filteredSignals = () => S.signals.filter(matchQ);
const filteredAnalysts = () => S.analysts.filter(matchA);

// For a viewer who holds the levels, a still-open signal whose stop or target was already touched (market data)
// is shown apart: the chain will only confirm it at expiry.
function estimatedClosed(s: Signal): boolean {
  const c = S.clear[s.id.toString()]; if (!c || c.entry === 0n) return false;
  const pair = PAIR_NAMES[s.pair] ?? ''; const cs = candlesFor(pair, s.publishedAt, s.expiresAt, pokes[s.id.toString()] ?? []);
  if (cs.length < 2) return false;
  const ph = tradeState(cs, { entry: Number(c.entry) / 1e8, stop: Number(c.stop) / 1e8, target: Number(c.target) / 1e8 }, s.publishedAt, Math.max(1, cs[1].t - cs[0].t)).phase;
  return ph === 'stop' || ph === 'target';
}
function signalsView() {
  const live = (s: Signal) => s.status === 0 && s.expiresAt * 1000 > Date.now();
  const open = filteredSignals().filter((s) => live(s) && !estimatedClosed(s));
  const closing = filteredSignals().filter((s) => live(s) && estimatedClosed(s));
  const rest = filteredSignals().filter((s) => !live(s));
  return `<section class="card"><h2>${t('Open signals')} <span class="muted">(${open.length})</span></h2><p class="sub">${t('Every signal is a public fact; its levels are not. Outcomes appear only after the Zama KMS proof is verified on-chain.')}</p>
    ${list(open, decryptBtn, S.q ? t('Nothing matches your search.') : t('No open signals right now.'))}</section>
    ${closing.length ? `<section class="card" style="margin-top:14px"><h2>${t('Closed · awaiting settlement')} <span class="muted">(${closing.length})</span></h2><p class="sub">${t('Your decrypted levels show stop or target already touched (market data). The contract confirms it with the KMS proof at expiry.')}</p>
    ${list(closing, decryptBtn, '')}</section>` : ''}
    <section class="card" style="margin-top:14px"><h2>${t('Settled & pending')} <span class="muted">(${rest.length})</span></h2>
    ${list(rest, decryptBtn, S.q ? t('Nothing matches your search.') : t('No settled signals yet.'))}</section>`;
}
function trackView() {
  const al = filteredAnalysts();
  if (!al.length) return `<section class="grid"><div class="card empty">${S.q ? t('Nothing matches your search.') : t('No analysts yet. Be the first: Publish tab.')}</div></section>`;
  // El track record COMPLETO de cada analista vive aqui (6 meses, mes a mes y cada operacion). Follow lleva la version simplificada.
  return `<section class="track-list">${al.map((a) => {
    const tk = DEC_TRACKS[a.name];
    return `<div class="track-an"><div class="track-an-h">${photo(a, 52)}<div class="track-an-id"><b>${esc(a.name)}</b><span class="muted mono">${short(a.address)}</span></div>${tk ? `<span class="track-an-coin">${coinLogo(tk.coin + '/USD')}<b>${esc(tk.coin)}</b></span>` : ''}</div>${tk ? decTrackPanel(a.name, true) : `<div class="card empty">${t('No verified record yet for this analyst.')}</div>`}</div>`;
  }).join('')}</section>`;
}

function analystView(m: Analyst | undefined) {
  const f = S.form;
  const mine = S.signals.filter((s) => same(s.analyst, S.account));
  const gate = !S.account ? `<div class="gate"><p>${t('Connect your wallet to publish.')}</p><button class="btn solid" data-act="connect">${t('Connect wallet')}</button></div>` : !onChain() ? `<div class="gate"><p>${t('Switch to BNB Smart Chain Testnet.')}</p><button class="btn solid" data-act="switch">${t('Switch network')}</button></div>` : '';
  return `${gate}<section class="grid two">
    <div class="card">
      ${m ? `<div class="an-top">${photo(m)}<div class="an-id"><b>${esc(m.name)}</b><div class="muted">${t('Registered analyst')} · ${t('fee')} ${formatUnits(m.fee, 6)} cUSDt / 30 ${t('days')}</div></div></div>
        <div class="an-stats"><span><b>${m.published}</b>${t('published')}</span><span><b class="up">${m.wins}</b>${t('wins')}</span><span><b class="down">${m.losses}</b>${t('losses')}</span><span><b>${m.notFilled}</b>${t('unfilled')}</span></div>`
      : `<h2>${t('1 · Register as analyst')}</h2><p class="sub">${t('Your name and fee are public. Your signals never are.')}</p>
        <div class="fields"><div class="field"><label>${t('Public name')}</label><input data-reg="name" value="${esc(S.reg.name)}" placeholder="Atlas" maxlength="32"></div>
        <div class="field"><label>${t('Fee (cUSDt / 30 days)')}</label><input data-reg="fee" value="${esc(S.reg.fee)}" inputmode="decimal"></div></div>
        <div class="card-foot"><span></span><button class="btn solid" data-act="register" ${S.busy || !S.account || !onChain() ? 'disabled' : ''}>${t('Register')}</button></div>`}
    </div>
    <div class="card">
      <h2>${m ? t('Publish a confidential signal') : t('2 · Publish a confidential signal')}</h2>
      <p class="sub">${t('Prices in USD. The levels are encrypted in your browser before they leave it; the contract checks their consistency on ciphertexts and stores only handles.')}</p>
      <details class="what"><summary>${t('What is a signal?')}</summary><p>${t('A signal is a trade idea with three prices: where to <b>enter</b>, where to cut the loss (<b>stop</b>) and where to take profit (<b>target</b>). Example: BNB long, enter at 850, stop 820, target 900. If the price reaches 900 before 820, the signal wins.')}</p></details>
      <div class="fields">
        <div class="field"><label>${t('Pair')}</label>${pairDropdown(f.pair)}</div>
        <div class="field"><label>${t('Direction')}</label><div class="seg"><button data-dir="1" class="long ${f.isLong ? 'on' : ''}">${t('LONG')}</button><button data-dir="0" class="short ${!f.isLong ? 'on' : ''}">${t('SHORT')}</button></div></div>
        <div class="field"><label>${t('Expires in (hours)')}</label><input data-form="hours" value="${esc(f.hours)}" inputmode="decimal"></div>
      </div>
      <div class="feedline"><span class="muted">${t('Settlement price')}</span><b class="mono">${S.feedPrice[f.pair] !== undefined ? fmtP(S.feedPrice[f.pair]) : '…'}</b><span class="muted">· ${t(sourceOf(f.pair))}</span>${S.feedPrice[f.pair] !== undefined ? `<button class="linkbtn" data-use-feed>${t('Use as entry')}</button>` : ''}</div>
      <div class="fields">
        <div class="field"><label>${t('Entry')}</label><input data-form="entry" value="${esc(f.entry)}" placeholder="${t('e.g. 612.50')}" inputmode="decimal"></div>
        <div class="field"><label>${t('Stop')}</label><div class="unit"><input data-form="stop" value="${esc(f.stop)}" placeholder="${f.stopPct ? (f.isLong ? '0.6' : '0.6') : (f.isLong ? t('below entry') : t('above entry'))}" inputmode="decimal"><button type="button" class="ut ${f.stopPct ? 'pct' : ''}" data-unit="stopPct" title="${t('Switch between price and percent')}">${f.stopPct ? '%' : '$'}</button></div>${f.stopPct && resolved(f, 'stop') ? `<small class="hint">= $${resolved(f, 'stop')!.toLocaleString('en-US', { maximumFractionDigits: 4 })}</small>` : ''}</div>
        <div class="field"><label>${t('Target')}</label><div class="unit"><input data-form="target" value="${esc(f.target)}" placeholder="${f.targetPct ? '1.2' : (f.isLong ? t('above entry') : t('below entry'))}" inputmode="decimal"><button type="button" class="ut ${f.targetPct ? 'pct' : ''}" data-unit="targetPct" title="${t('Switch between price and percent')}">${f.targetPct ? '%' : '$'}</button></div>${f.targetPct && resolved(f, 'target') ? `<small class="hint">= $${resolved(f, 'target')!.toLocaleString('en-US', { maximumFractionDigits: 4 })}</small>` : ''}</div>
      </div>
      <div class="card-foot">${!m ? `<p class="note">${t('Register first (left).')}</p>` : `<p class="note">${t('Encryption happens locally with no prompt; MetaMask asks once to send the transaction.')}</p>`}<button class="btn solid" data-act="publish" ${S.busy || !m ? 'disabled' : ''}>${t('Encrypt & publish')}</button></div>
    </div>
  </section>
  <section class="card" style="margin-top:14px"><h2>${t('My signals')}</h2><p class="sub">${t('You can always decrypt your own levels and close a signal early.')}</p>
    ${list(mine, (s) => `${decryptBtn(s)}${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>${t('Close now')}</button>` : ''}`, S.account ? t('You have not published yet.') : t('Connect your wallet to see your signals.'))}</section>`;
}

// ---- verified track record attached to each Follow analyst: equity curve + key stats + real trade history ----
function decEquity(tk: DecTrack): string {
  const pts = [tk.cap0, ...tk.months.map((m) => m.eq)];
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const W = 280, H = 58, pad = 4;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (W - 2 * pad);
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - 2 * pad);
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`;
  return `<svg class="dt-eq" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="dt-area" d="${area}"/><path class="dt-line" d="${line}"/></svg>`;
}
function decTradeRow(tr: DecTrade): string {
  const d = new Date(tr.t);
  const date = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const win = tr.res === 'won', long = tr.side === 'Long';
  const p = Math.abs(tr.pnl), pnl = (tr.pnl >= 0 ? '+' : '-') + '$' + (p >= 1000 ? (p / 1000).toFixed(1) + 'k' : p.toFixed(0));
  return `<div class="dt-row"><span class="mono muted">${date}</span><span class="${long ? 'up' : 'down'}">${long ? t('Long') : t('Short')}</span><span class="mono">${tr.e}</span><span class="mono">${tr.x}</span><span class="${win ? 'up' : 'down'}">${win ? t('Win') : t('Loss')}</span><span class="mono ${tr.pnl >= 0 ? 'up' : 'down'}">${pnl}</span></div>`;
}
function downloadTrackCsv(name: string) {
  const tk = DEC_TRACKS[name];
  if (!tk) return;
  const head = ['date_utc', 'side', 'entry', 'exit', 'result', 'R', 'pnl_usd'];
  const rows = tk.trades.map((tr) => [new Date(tr.t).toISOString().slice(0, 10), tr.side, tr.e, tr.x, tr.res, tr.R, tr.pnl.toFixed(2)].join(','));
  const meta = `# ${tk.name} · ${tk.coin} · ${tk.iv} · ${tk.strat} · 6 months · return ${tk.ret6}% · hit ${tk.hit}% · max drawdown ${tk.dd}% · ${tk.signals} signals · real backtest on public Binance candles, net of fees`;
  const csv = `${meta}\n${head.join(',')}\n${rows.join('\n')}\n`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `track-record-${tk.name}-${tk.coin}-6m.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function decMonthBars(tk: DecTrack): string {
  const max = Math.max(...tk.months.map((m) => Math.abs(m.pnl)), 1);
  return `<div class="dt-months"><div class="dt-months-h">${t('Month by month')}</div><div class="dt-mo-row">${tk.months.map((m) => {
    const up = m.pnl >= 0; const h = Math.max(8, Math.round((Math.abs(m.pnl) / max) * 100));
    const lbl = new Date(m.m + '-01T00:00:00Z').toLocaleDateString('en', { month: 'short', timeZone: 'UTC' });
    const amt = (up ? '+' : '-') + '$' + (Math.abs(m.pnl) >= 1000 ? (Math.abs(m.pnl) / 1000).toFixed(1) + 'k' : Math.abs(m.pnl).toFixed(0));
    return `<div class="dt-mo"><span class="dt-mo-amt ${up ? 'up' : 'down'}">${amt}</span><div class="dt-mo-track"><i class="${up ? 'up' : 'down'}" style="height:${h}%"></i></div><span class="dt-mo-lbl">${lbl}</span></div>`;
  }).join('')}</div></div>`;
}
function decTrackPanel(name: string, full = false): string {
  const tk = DEC_TRACKS[name];
  if (!tk) return '';
  return `<section class="dt-panel${full ? ' dt-full' : ''}">
    <header class="dt-ph"><div><b>${t('Verified track record')}</b><span class="muted mono"> · ${esc(tk.coin)} · ${esc(tk.iv)} · ${esc(tk.strat)} · ${t('6 months')}</span></div><div class="dt-ph-r">${full ? `<button type="button" class="linkbtn dt-dl" data-dltrack="${esc(name)}" title="${t('Download the full 6-month record as CSV')}">${t('Download CSV')}</button>` : ''}<span class="dt-ret up">+${tk.ret6}%</span></div></header>
    <div class="dt-body">
      <div class="dt-left">
        ${decEquity(tk)}
        <div class="dt-stats">
          <span><b>${tk.negs6}</b><i>${t('losing months')}</i></span>
          <span><b>${tk.hit}%</b><i>${t('hit rate')}</i></span>
          <span><b>${tk.dd}%</b><i>${t('max drawdown')}</i></span>
          <span><b>${tk.signals}</b><i>${t('signals')}</i></span>
        </div>
      </div>
      ${full ? `<div class="dt-right">
        <div class="dt-th"><span>${t('Date')}</span><span>${t('Side')}</span><span>${t('Entry')}</span><span>${t('Exit')}</span><span>${t('Result')}</span><span>P&amp;L</span></div>
        <div class="dt-rows">${tk.trades.map(decTradeRow).join('')}</div>
      </div>` : ''}
    </div>
    ${full ? decMonthBars(tk) : ''}
    <p class="dt-note">${full ? t('Real backtest on public Binance candles, 45m, net of fees. The confidential on-chain record starts fresh; this is the analyst\'s verifiable history.') : t('Simplified view. The full month-by-month record and every trade are in the Track record tab.')}</p>
  </section>`;
}

function followerView() {
  const heroOf = (feat: Analyst) => {
    const featActive = subActive(feat.address);
    return `<section class="follow-hero">
    <div class="fh-left">
      ${photo(feat, 128)}
      <div class="fh-name"><b>${esc(feat.name)}</b><span class="mono muted">${short(feat.address)}</span></div>
      <div class="fh-meta"><span><b>${feat.published}</b>${t('published')}</span><span><b>${feat.wins + feat.losses}</b>${t('settled')}</span><span><b>${formatUnits(feat.fee, 6)}</b>cUSDt / 30 d</span></div>
      <button class="btn ${featActive ? 'ghost' : 'solid'}" data-act="subscribe" data-a="${feat.address}" ${S.busy || !S.account ? 'disabled' : ''}>${featActive ? t('Renew') : t('Subscribe')} · ${formatUnits(feat.fee, 6)} cUSDt</button>
      ${featActive ? (subOf(feat.address)?.paid === false ? `<span class="fh-state down">${t('Not paid: no cUSDt at payment time. Get cUSDt and press Renew.')}</span>` : `<span class="fh-state up">${t('Subscribed')} · ${left(subOf(feat.address)!.until)}${subOf(feat.address)?.paid ? ` · ${t('paid')}` : ''}</span>${subOf(feat.address)?.paid === undefined ? `<button class="linkbtn" data-check="${feat.address}">${t('Check payment')}</button>` : ''}`) : `<span class="fh-state muted">${t('Not subscribed')}</span>`}
    </div>
    <div class="fh-right">
      <button class="btn ${S.account && S.faucetClaimed === false ? 'solid' : 'ghost'} sm fh-faucet" data-act="faucet" ${S.busy || !S.account ? 'disabled' : ''}>${S.faucetClaimed ? t('Faucet · claimed') : t('Faucet · 1,000 cUSDt')}</button>
      <div class="eyebrow">${t('Follow an analyst')}</div>
      <h2>${t('Pay in confidential cUSDt. Decrypt only what you paid for.')}</h2>
      <ol class="flow">
        <li><i>1</i><div><b>${t('Get test tokens')}</b><p>${t('cUSDt is an ERC-7984 confidential token: even balances are encrypted.')} ${t('You also need a little tBNB for gas:')} <a href="https://www.bnbchain.org/en/testnet-faucet" target="_blank" rel="noopener">${t('official BNB testnet faucet')}</a>. ${t('The faucet button is at the top right.')}</p></div></li>
        <li><i>2</i><div><b>${t('Subscribe')}</b><p>${t('Two prompts: allow the contract to charge once, then pay. The amount moved is encrypted; the contract keeps an encrypted <i>paid</i> flag.')}</p></div></li>
        <li><i>3</i><div><b>${t('Decrypt')}</b><p>${t('Open any signal of that analyst and press <b>Decrypt levels</b>. You sign one permit per session; the KMS re-encrypts the levels for your browser only.')}</p></div></li>
      </ol>
    </div>
  </section>${decTrackPanel(feat.name)}`;
  };
  // Follow muestra SOLO los analistas y su track record. Las senales viven en el tab Signals.
  return filteredAnalysts().map(heroOf).join('');
}

function keeperView() {
  const pending = S.signals.filter((s) => s.status !== 2);
  const isFeedOwner = same(S.feedOwner, S.account);
  return `<section class="grid two">
    <div class="card panel"><div class="eyebrow">${t('Settlement')}</div><h2>${t('How settlement works')}</h2>
      <ol class="flow">
        <li><i>1</i><div><b>${t('Poke')}</b><p>${t('Anyone pushes the latest Chainlink price into a signal. The contract updates the encrypted <i>filled / target / stop</i> flags over the price range since the previous poke.')}</p></div></li>
        <li><i>2</i><div><b>${t('Seal')}</b><p>${t('After expiry (or earlier, by the analyst) the encrypted outcome is computed and marked publicly decryptable.')}</p></div></li>
        <li><i>3</i><div><b>${t('Finalize')}</b><p>${t('The KMS decryption and its signatures are submitted; <code>FHE.checkSignatures</code> verifies them on-chain and the score updates.')}</p></div></li>
      </ol>
      <p class="note">${t('A permissionless keeper (GitHub Actions, every 10 min) does this automatically. The buttons below let anyone do it by hand.')}</p></div>
    <div class="card panel"><div class="eyebrow">${t('Demo')}</div><h2>${t('DEMO/USD feed')}</h2><p class="sub">${t('Owner-settable mock feed for live demos. BNB, BTC and ETH use real Chainlink aggregators on BSC testnet.')}</p>
      <div class="row"><div class="field"><label>${t('New price (USD)')}</label><input data-demo value="${esc(S.demoPrice)}" placeholder="104.50" inputmode="decimal"></div>
      <button class="btn" data-act="demoPrice" style="margin-top:18px" ${S.busy || !isFeedOwner ? 'disabled' : ''}>${t('Set price')}</button></div>
      <p class="note">${isFeedOwner ? t('You own the demo feed.') : t('Only the demo-feed owner can set it. Anyone can poke.')}</p></div>
  </section>
  <h2 class="h">${t('Pending settlement')}</h2>
  ${list(pending, (s) => `
      ${s.status === 0 && s.expiresAt * 1000 > Date.now() ? `<button class="btn ghost sm" data-act="poke" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>${t('Poke')}</button>` : ''}
      ${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy || !S.account || (s.expiresAt * 1000 > Date.now() && !same(s.analyst, S.account)) ? 'disabled' : ''} title="${s.expiresAt * 1000 > Date.now() && !same(s.analyst, S.account) ? t('Only the analyst can seal before expiry') : ''}">${t('Seal')}</button>` : ''}
      ${s.status === 1 ? `<button class="btn sm solid" data-act="finalize" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>${t('Finalize with KMS proof')}</button>` : ''}`, t('Everything is settled.'))}`;
}

function verifyView() {
  const done = S.signals.filter((s) => s.status === 2);
  const row = (label: string, addr: string, extra = '') => `<tr><td>${label}</td><td class="mono"><a href="${EXPLORER}/address/${addr}" target="_blank" rel="noopener">${addr}</a></td><td>${extra}</td></tr>`;
  return `<section class="grid two">
    <div class="card panel"><div class="eyebrow">${t('Contracts')}</div><h2>${t('Verify it yourself')}</h2><p class="sub">${t('Everything a reviewer needs to check this deployment without trusting us.')}</p>
      <table class="vt"><tbody>
        ${row('ConfidentialSignals', SIGNALS, `<a href="https://repo.sourcify.dev/97/${SIGNALS}" target="_blank" rel="noopener">Sourcify</a>`)}
        ${row(t('Payment token (ERC-7984)'), TOKEN, `<a href="https://repo.sourcify.dev/97/${TOKEN}" target="_blank" rel="noopener">Sourcify</a>`)}
        ${Object.entries(CFG.pairs).filter(([p]) => !HIDDEN_PAIRS.has(p) && p !== 'DEMO/USD').map(([p, a]) => row(`Feed ${p}`, a, p.endsWith('/USD') ? 'Chainlink' : t('Spot mirror (keeper, 10 min)'))).join('')}
      </tbody></table>
      <h3 class="h">${t('Mainnet pre-deployment')}</h3>
      <table class="vt"><tbody><tr><td>${t('Same bytecode on BNB Smart Chain mainnet')}</td><td class="mono"><a href="https://bscscan.com/address/0xf27ddc3676421ddc776212a9b2182bd2c511a2d9#code" target="_blank" rel="noopener">0xf27ddc3676421ddc776212a9b2182bd2c511a2d9</a></td><td>${t('verified · paused until Zama activates BNB mainnet (announced Q1 2027)')}</td></tr></tbody></table>
      <h3 class="h">${t('Event indexer')}</h3>
      <table class="vt"><tbody><tr><td>Goldsky subgraph</td><td class="mono"><a href="${GOLDSKY_URL}" target="_blank" rel="noopener">confidential-signals-chapel/1.0.0</a></td><td>${S.indexer === 'goldsky' ? t('in use') : S.indexer === 'rpc' ? t('unreachable, RPC logs in use') : '…'}</td></tr></tbody></table>
      <h3 class="h">${t('Zama host contracts on BSC testnet')}</h3>
      <table class="vt"><tbody>${row('ACL', ZAMA.acl)}${row('FHEVM Executor', ZAMA.executor)}${row('KMS Verifier', ZAMA.kms)}${row('Input Verifier', ZAMA.inputVerifier)}</tbody></table>
    </div>
    <div class="card panel"><div class="eyebrow">${t('Audit')}</div><h2>${t('How to audit an outcome')}</h2>
      <ol class="flow">
        <li><i>1</i><div><p>${t('Open the finalize transaction of a signal (list on the right). Its input holds the outcome handle, the KMS cleartext and the KMS signatures.')}</p></div></li>
        <li><i>2</i><div><p>${t('The contract reverts unless <code>FHE.checkSignatures</code> accepts those signatures against the KMS Verifier above, so a mined finalize is a verified outcome.')}</p></div></li>
        <li><i>3</i><div><p>${t('Compare the outcome handle in the transaction with <code>getSignal(id)</code>: they must match. Levels never appear in any transaction, log or storage slot in clear.')}</p></div></li>
        <li><i>4</i><div><p>${t('Source code: Sourcify full match for every contract; tests and CI in the repository.')}</p></div></li>
      </ol>
      <p class="note"><a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals/blob/main/CONFIDENTIALITY.md" target="_blank" rel="noopener">CONFIDENTIALITY.md</a> · <a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals/blob/main/SECURITY.md" target="_blank" rel="noopener">SECURITY.md</a></p>
    </div>
  </section>
  <h2 class="h">${t('Verified outcomes')}</h2>
  ${done.length ? `<table class="vt wide"><thead><tr><th>#</th><th>${t('Pair')}</th><th>${t('Result')}</th><th>${t('Outcome handle')}</th><th>${t('Finalize transaction')}</th></tr></thead><tbody>
    ${done.map((s) => { const p = S.proofs[s.id.toString()]; return `<tr><td class="mono">#${s.id}</td><td>${esc(PAIR_NAMES[s.pair] ?? '')} <span class="${s.isLong ? 'up' : 'down'}">${s.isLong ? t('LONG') : t('SHORT')}</span></td><td><span class="tag ${s.result === 1 ? 'win' : s.result === 2 ? 'loss' : ''}">${t(RESULT[s.result])}</span></td><td class="mono small">${short(s.outcomeHandle)}</td><td class="mono">${p ? `<a href="${EXPLORER}/tx/${p.tx}" target="_blank" rel="noopener">${short(p.tx)} ↗</a>` : `<a href="${EXPLORER}/address/${SIGNALS}#events" target="_blank" rel="noopener">events ↗</a>`}</td></tr>`; }).join('')}
  </tbody></table>` : `<div class="empty">${t('No verified outcomes yet. Signals settle at expiry.')}</div>`}`;
}

// ------------------------------------------------------------------ events
function bind() {
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => (b.onclick = (ev) => {
    ev.preventDefault();
    S.tab = b.dataset.tab as Tab; location.hash = S.tab; render();
    const tabs = document.querySelector('.tabs') as HTMLElement | null;
    if (tabs && b.closest('.starter, .an, .brand')) window.scrollTo({ top: tabs.offsetTop - 10, behavior: 'smooth' });
  }));
  document.querySelectorAll<HTMLElement>('[data-welcome]').forEach((b) => (b.onclick = () => {
    S.welcome = false; localStorage.setItem('cs-welcome', '1');
    S.tab = b.dataset.welcome as Tab; location.hash = S.tab; render();
    if (S.tab !== 'track' && !S.account) void run('Connecting', connect);
  }));
  const wclose = document.querySelector<HTMLElement>('[data-welcome-close]');
  if (wclose) wclose.onclick = () => { S.welcome = false; localStorage.setItem('cs-welcome', '1'); render(); };
  const whc = document.querySelector<HTMLElement>('[data-wh-close]');
  if (whc) whc.onclick = () => { S.walletHelp = false; render(); };
  const whbg = document.querySelector<HTMLElement>('[data-wh-bg]');
  if (whbg) whbg.onclick = (ev) => { if (ev.target === whbg) { S.walletHelp = false; render(); } };
  const cpl = document.querySelector<HTMLElement>('[data-copy-link]');
  if (cpl) cpl.onclick = async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname); toast(t('Link copied'), 'ok'); } catch { toast(location.origin + location.pathname, 'ok'); } };
  const tut = document.querySelector<HTMLElement>('[data-tutorial]');
  if (tut) tut.onclick = () => { S.welcome = false; localStorage.setItem('cs-welcome', '1'); render(); startTour((tab) => { if (S.tab !== tab) { S.tab = tab; location.hash = tab; render(); } }, () => render()); };
  document.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => (b.onclick = () => { setLang(b.dataset.lang as 'en' | 'es'); render(); }));
  bindCharts();
  if (S.keepScroll) { const dm = document.querySelector<HTMLElement>('.day-modal'); if (dm) dm.scrollTop = S.keepScroll; }
  if (S.loaded && !S.entered) { S.entered = true; enterOnce(); }
  mountCipher();
  bindScore();
  mountCountdown();
  const help = document.querySelector<HTMLElement>('[data-help]');
  if (help) help.onclick = () => { S.welcome = true; render(); };
  document.querySelectorAll<HTMLElement>('[data-open]').forEach((b) => (b.onclick = () => { S.openAnalyst = same(S.openAnalyst, b.dataset.open) ? undefined : (b.dataset.open as Address); render(); }));
  document.querySelectorAll<HTMLElement>('[data-dltrack]').forEach((b) => (b.onclick = () => downloadTrackCsv(b.dataset.dltrack!)));
  const sb = document.querySelector<HTMLInputElement>('[data-search]');
  if (sb) { sb.oninput = () => { S.q = sb.value; const pos = sb.selectionStart; render(); const nb = document.querySelector<HTMLInputElement>('[data-search]'); if (nb) { nb.focus(); nb.setSelectionRange(pos, pos); } }; }
  const sc = document.querySelector<HTMLElement>('[data-search-clear]'); if (sc) sc.onclick = () => { S.q = ''; render(); };
  const at = document.querySelector<HTMLElement>('[data-acct-toggle]'); if (at) at.onclick = (e) => { e.stopPropagation(); S.acctMenu = !S.acctMenu; render(); };
  const dc2 = document.querySelector<HTMLElement>('[data-disconnect]'); if (dc2) dc2.onclick = () => void disconnect();
  const cpa = document.querySelector<HTMLElement>('[data-copy-acct]'); if (cpa) cpa.onclick = async () => { try { await navigator.clipboard.writeText(S.account!); toast(t('Address copied'), 'ok'); } catch { /* ignore */ } };
  const ddt = document.querySelector<HTMLElement>('[data-dd-toggle]'); if (ddt) ddt.onclick = (e) => { e.stopPropagation(); S.ddOpen = !S.ddOpen; render(); };
  document.querySelectorAll<HTMLElement>('[data-pair]').forEach((b) => (b.onclick = () => { S.form.pair = b.dataset.pair!; S.ddOpen = false; render(); }));
  document.querySelectorAll<HTMLElement>('[data-unit]').forEach((b) => (b.onclick = () => { const k = b.dataset.unit as 'stopPct' | 'targetPct'; S.form[k] = !S.form[k]; render(); }));
  document.querySelectorAll<HTMLElement>('[data-check]').forEach((b) => (b.onclick = () => run(t('Checking payment'), () => checkPaid(b.dataset.check as Address))));
  const uf = document.querySelector<HTMLElement>('[data-use-feed]'); if (uf) uf.onclick = () => { const v = S.feedPrice[S.form.pair]; if (v !== undefined) { S.form.entry = String(Number(v.toFixed(8))); render(); } };
  document.querySelectorAll<HTMLInputElement>('[data-form]').forEach((i) => (i.oninput = () => { (S.form as Record<string, unknown>)[i.dataset.form!] = i.value; if (i.tagName === 'SELECT') render(); }));
  document.querySelectorAll<HTMLInputElement>('[data-reg]').forEach((i) => (i.oninput = () => { (S.reg as Record<string, string>)[i.dataset.reg!] = i.value; }));
  document.querySelectorAll<HTMLButtonElement>('[data-dir]').forEach((b) => (b.onclick = () => { S.form.isLong = b.dataset.dir === '1'; render(); }));
  const demo = document.querySelector<HTMLInputElement>('[data-demo]');
  if (demo) demo.oninput = () => { S.demoPrice = demo.value; };
  document.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.act!;
      const id = b.dataset.id ? BigInt(b.dataset.id) : undefined;
      const sig = id !== undefined ? S.signals.find((s) => s.id === id)! : undefined;
      const a = b.dataset.a as Address | undefined;
      const then = b.dataset.then as Tab | undefined;
      const map: Record<string, [string, () => Promise<void>]> = {
        connect: ['Connecting', async () => { await connect(); if (then && S.account) { S.tab = then; location.hash = then; render(); } }], switch: ['Switching network', switchNetwork], refresh: ['Refreshing', refresh],
        register: ['Registering', register], publish: ['Publishing', publish], faucet: ['Minting test tokens', faucet],
        subscribe: ['Subscribing', () => subscribe(a!)], checkPaid: ['Checking payment', () => checkPaid(a!)],
        reveal: ['Decrypting', () => reveal(sig!)], poke: ['Poking', () => poke(id!)], seal: ['Sealing', () => seal(id!)],
        finalize: ['Finalizing', () => finalize(sig!)], demoPrice: ['Setting demo price', setDemoPrice],
      };
      const [label, fn] = map[act];
      void run(label, fn);
    };
  });
}

document.documentElement.lang = lang;
document.addEventListener('click', (e) => { const el = e.target as HTMLElement; let changed = false; if (S.ddOpen && !el.closest('[data-dd]')) { S.ddOpen = false; changed = true; } if (S.acctMenu && !el.closest('[data-acct]')) { S.acctMenu = false; changed = true; } if (changed) render(); });
const modalOpen = () => !!(S.dayModal || S.walletHelp || S.welcome || S.ddOpen);
onChartData(() => { if (!S.busy && !tourActive() && !modalOpen() && !document.activeElement?.matches('input')) render(); });
render();
void detectWallet().then(refresh).catch((e) => { if (PREVIEW) { applyPreview(); S.loaded = true; render(); } else fail(e); });
document.addEventListener('cs-lang', () => render());
window.setInterval(() => { if (!S.busy && !tourActive() && !modalOpen() && !document.activeElement?.matches('input')) render(); }, 30000);
