import './style.css';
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
import { encryptUint64s, publicDecryptWithProof, userDecrypt } from './fhe';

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
type Tab = 'track' | 'analyst' | 'follower' | 'keeper';
const TABS: Record<Tab, string> = { track: 'Track record', analyst: 'Publish', follower: 'Follow', keeper: 'Settlement' };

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
  tab: ((['track', 'analyst', 'follower', 'keeper'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'track') as Tab),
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
  form: { pair: Object.keys(CFG.pairs).find((p) => p !== 'DEMO/USD') ?? 'DEMO/USD', isLong: true, entry: '', stop: '', target: '', hours: '24' },
  reg: { name: '', fee: '10' },
  demoPrice: '',
  openAnalyst: undefined as Address | undefined,
  loaded: false,
  welcome: localStorage.getItem('cs-welcome') !== '1',
};

const publicClient: PublicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
let wallet: WalletClient | undefined;
const eth = () => (window as unknown as { ethereum?: EIP1193Provider }).ethereum;

// ------------------------------------------------------------------ helpers
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const price = (p: bigint) => (Number(p) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 4 });
const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const ago = (ts: number) => { const d = Math.max(0, Math.floor(Date.now() / 1000 - ts)); return d < 3600 ? `${Math.floor(d / 60)} min ago` : d < 86400 ? `${Math.floor(d / 3600)} h ago` : `${Math.floor(d / 86400)} d ago`; };
const left = (ts: number) => { const d = ts - Math.floor(Date.now() / 1000); if (d <= 0) return 'expired'; return d < 3600 ? `${Math.floor(d / 60)} min left` : d < 86400 ? `${Math.floor(d / 3600)} h left` : `${Math.floor(d / 86400)} d left`; };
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
    if (acc) S.account = acc;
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
  if (!e) { toast('No wallet detected. Install MetaMask, or open this page from the MetaMask app browser.', 'err'); return; }
  wallet = createWalletClient({ chain: bscTestnet, transport: custom(e) });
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
    const [analyst, pair, isLong, publishedAt, expiresAt, lastPrice, status, result, outcomeHandle] = r as unknown as [Address, Hex, boolean, number, number, bigint, number, number, Hex];
    return { id: ids[i], analyst, pair, isLong, publishedAt: Number(publishedAt), expiresAt: Number(expiresAt), lastPrice, status, result, outcomeHandle };
  }).reverse();

  const addrs = Number(aCount) ? ((await publicClient.multicall({ contracts: Array.from({ length: Number(aCount) }, (_, i) => ({ ...C, functionName: 'analystList', args: [BigInt(i)] })), allowFailure: false })) as Address[]) : [];
  const infos = addrs.length ? ((await publicClient.multicall({ contracts: addrs.map((a) => ({ ...C, functionName: 'analysts', args: [a] })), allowFailure: false })) as unknown as [string, bigint, boolean, number, number, number, number, number][]) : [];
  S.analysts = infos.map((x, i) => ({ address: addrs[i], name: x[0], fee: x[1], active: x[2], published: x[3], wins: x[4], losses: x[5], notFilled: x[6], invalid: x[7] }));

  if (S.account && S.analysts.length) {
    const subs = (await publicClient.multicall({ contracts: S.analysts.map((a) => ({ ...C, functionName: 'subscriptionOf', args: [S.account!, a.address] })), allowFailure: false })) as unknown as [number, Hex][];
    S.analysts.forEach((a, i) => { S.subs[a.address.toLowerCase()] = { until: Number(subs[i][0]), paid: S.subs[a.address.toLowerCase()]?.paid }; });
  }
  if (S.account) S.balance = await publicClient.getBalance({ address: S.account }).catch(() => undefined);
  try { S.feedOwner = await publicClient.readContract({ address: CFG.DemoFeed, abi: feedAbi, functionName: 'owner' }); } catch { /* ignore */ }
  S.loaded = true;
  render();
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

async function publish() {
  const wc = w();
  const f = S.form;
  const toP = (v: string) => BigInt(Math.round(parseFloat(v) * 1e8));
  const [entry, stop, target] = [toP(f.entry), toP(f.stop), toP(f.target)];
  if (![entry, stop, target].every((x) => x > 0n)) throw new Error('Enter entry, stop and target');
  const okOrder = f.isLong ? stop < entry && entry < target : target < entry && entry < stop;
  if (!okOrder) throw new Error(f.isLong ? 'Long: stop < entry < target' : 'Short: target < entry < stop');
  toast('Encrypting the three levels in your browser (FHE)…');
  const { handles, inputProof } = await encryptUint64s(publicClient, SIGNALS, S.account!, [entry, stop, target]);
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

async function subscribe(analyst: Address) {
  const wc = w();
  const until = Math.floor(Date.now() / 1000) + 3600;
  const h1 = await wc.writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'setOperator', args: [SIGNALS, until], account: S.account!, chain: bscTestnet });
  await tx(h1, 'Allow payment (1 h)');
  const h2 = await wc.writeContract({ ...C, functionName: 'subscribe', args: [analyst], account: S.account!, chain: bscTestnet });
  await tx(h2, 'Subscribe');
  await refresh();
}

async function checkPaid(analyst: Address) {
  const wc = w();
  const [, paidHandle] = await publicClient.readContract({ ...C, functionName: 'subscriptionOf', args: [S.account!, analyst] });
  const [paid] = await userDecrypt(publicClient, wc, S.account!, SIGNALS, [paidHandle]);
  S.subs[analyst.toLowerCase()] = { ...S.subs[analyst.toLowerCase()], paid: Boolean(paid) };
  toast(paid ? 'Payment flag: paid' : 'Payment flag: NOT paid (get cUSDt from the faucet and renew)', paid ? 'ok' : 'err');
}

async function reveal(sig: Signal) {
  const wc = w();
  let handles: [Hex, Hex, Hex];
  if (same(sig.analyst, S.account)) {
    const h = await publicClient.readContract({ ...C, functionName: 'getSignalHandles', args: [sig.id] });
    handles = [h[0], h[1], h[2]];
  } else {
    if (!subActive(sig.analyst)) throw new Error('Subscribe to this analyst first (Follow tab)');
    const hash = await wc.writeContract({ ...C, functionName: 'viewSignal', args: [sig.id], account: S.account!, chain: bscTestnet });
    await tx(hash, 'Request access');
    const v = await publicClient.readContract({ ...C, functionName: 'viewOf', args: [sig.id, S.account!] });
    handles = [v.entry, v.stop, v.target];
  }
  toast('Sign the decryption permit in MetaMask (once per session)…');
  const [entry, stop, target] = (await userDecrypt(publicClient, wc, S.account!, SIGNALS, handles)) as bigint[];
  S.clear[sig.id.toString()] = { entry, stop, target };
  if (entry === 0n) toast('Levels decrypt to 0: this subscription did not pay', 'err'); else toast('Levels decrypted for you only', 'ok');
}

async function poke(id: bigint) { const wc = w(); await tx(await wc.writeContract({ ...C, functionName: 'poke', args: [id], account: S.account!, chain: bscTestnet }), `Poke #${id}`); await refresh(); }
async function seal(id: bigint) { const wc = w(); await tx(await wc.writeContract({ ...C, functionName: 'seal', args: [id], account: S.account!, chain: bscTestnet }), `Seal #${id}`); await refresh(); }
async function finalize(sig: Signal) {
  const wc = w();
  toast('Fetching the KMS public decryption and its proof…');
  const d = await publicDecryptWithProof(publicClient, sig.outcomeHandle);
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
  app.innerHTML = `
    ${topBar()}
    ${hero()}
    ${S.account && onChain() ? starter(m) : ''}
    <nav class="tabs" role="tablist">
      ${(Object.keys(TABS) as Tab[]).map((t) => `<button role="tab" class="tab ${S.tab === t ? 'on' : ''}" data-tab="${t}">${TABS[t]}</button>`).join('')}
    </nav>
    ${!S.loaded ? '<div class="card empty">Loading on-chain data…</div>' : S.tab === 'track' ? trackView() : S.tab === 'analyst' ? analystView(m) : S.tab === 'follower' ? followerView() : keeperView()}
    <details class="logbox"><summary>Activity log <span class="muted">(${S.log.length})</span></summary>
      <div class="log">${S.log.map((l) => `<div class="${l.k ?? ''}"><span class="t">${l.t}</span>${esc(l.m)}</div>`).join('') || '<div class="muted">Nothing yet</div>'}</div></details>
    <footer>
      <span>Confidential Signals · DecFreedom · BNB Privacy Hackathon, Zama track</span>
      <a class="mono" href="${EXPLORER}/address/${SIGNALS}" target="_blank" rel="noopener">contract ${short(SIGNALS)}</a>
      <a class="mono" href="${EXPLORER}/address/${TOKEN}" target="_blank" rel="noopener">cUSDt ${short(TOKEN)}</a>
      <a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals" target="_blank" rel="noopener">Source & docs</a>
    </footer>
    ${S.welcome ? welcome() : ''}
    ${S.toast ? `<div class="toast ${S.toast.k}">${esc(S.toast.m)}</div>` : ''}
    ${S.busy ? `<div class="busy"><span class="spin"></span>${esc(S.busy)}…</div>` : ''}`;
  bind();
}

function walletPill() {
  if (!S.account) return `<button class="btn solid" data-act="connect">${S.hasWallet ? 'Connect wallet' : 'Install MetaMask'}</button>`;
  const net = onChain()
    ? `<span class="pill"><span class="dot"></span>BSC Testnet${S.balance !== undefined ? ` · ${(Number(S.balance) / 1e18).toFixed(3)} tBNB` : ''}</span>`
    : `<button class="pill warn" data-act="switch" title="Click to switch"><span class="dot"></span>Wrong network · switch</button>`;
  const h = parseInt(S.account.slice(2, 8), 16);
  const fox = `<span class="idn" style="background:conic-gradient(from ${h % 360}deg, hsl(${h % 360} 70% 55%), hsl(${(h * 7) % 360} 70% 45%), hsl(${h % 360} 70% 55%))"></span>`;
  return `${net}<span class="pill acct" title="${S.account}">${fox}${short(S.account)}</span>`;
}

function topBar() {
  return `<header class="top">
    <a class="brand" href="#track" data-tab="track"><span class="mark"><svg width="18" height="18" viewBox="0 0 32 32"><path d="M8 22 L14 12 L19 18 L24 9" fill="none" stroke="#E8B84B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      <div>Confidential Signals<small>by DecFreedom · BNB Smart Chain testnet · Zama FHE</small></div></a>
    <span class="sp"></span>
    ${walletPill()}
    <button class="btn ghost sm" data-act="refresh" title="Refresh" ${S.busy ? 'disabled' : ''}>↻</button>
    <button class="btn ghost sm" data-help title="What is this?">?</button>
  </header>`;
}

function hero() {
  const settled = S.analysts.reduce((n, a) => n + a.wins + a.losses, 0);
  const wins = S.analysts.reduce((n, a) => n + a.wins, 0);
  return `<section class="hero">
    <div>
      <h1>Verifiable track records, <em>without revealing the strategy</em>.</h1>
      <p>Analysts publish signals whose entry, stop and target are encrypted with fully homomorphic encryption. Only paying followers can decrypt them. The contract settles each signal on the encrypted levels against a Chainlink price and publishes only the outcome, verified by the Zama KMS.</p>
    </div>
    <div class="facts">
      <div class="fact"><b>${S.signals.length}</b><span>signals on-chain</span></div>
      <div class="fact"><b>${S.analysts.length}</b><span>analysts</span></div>
      <div class="fact"><b>${settled ? Math.round((wins / settled) * 100) + '%' : '—'}</b><span>hit rate (settled)</span></div>
      <div class="fact"><b>0</b><span>levels ever revealed publicly</span></div>
    </div>
  </section>`;
}

function starter(m: Analyst | undefined) {
  const mine = S.signals.filter((s) => same(s.analyst, S.account));
  const anySub = S.analysts.some((a) => subActive(a.address));
  const step = (done: boolean, n: number, title: string, text: string, act: string) =>
    `<div class="step ${done ? 'done' : ''}"><span class="n">${done ? '✓' : n}</span><div><b>${title}</b><p>${text}</p></div>${done || !act ? '' : `<button class="btn sm" data-tab="${act}">Go</button>`}</div>`;
  return `<section class="starter">
    <div class="steps-row">
      ${step(true, 1, 'Wallet connected', `${short(S.account!)} on BSC testnet`, '')}
      ${step(!!m, 2, m ? `Registered as ${esc(m.name)}` : 'Register as analyst', m ? `${m.published} signals published` : 'Public name + monthly fee. One transaction.', 'analyst')}
      ${step(mine.length > 0, 3, 'Publish a confidential signal', 'Entry, stop and target are encrypted in your browser.', 'analyst')}
      ${step(anySub, 4, 'Follow an analyst', 'Pay in confidential cUSDt and decrypt their levels.', 'follower')}
    </div>
  </section>`;
}

function welcome() {
  return `<div class="wl-bg"><div class="wl">
    <div class="wl-mark"><svg width="26" height="26" viewBox="0 0 32 32"><path d="M8 22 L14 12 L19 18 L24 9" fill="none" stroke="#E8B84B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
    <h2>Trading signals you can verify, that nobody can copy.</h2>
    <p>An analyst publishes a signal with its entry, stop and target <b>encrypted</b>. Followers who pay can decrypt it. When it expires, the contract checks the result against the Chainlink price <b>on the encrypted data</b> and publishes only win or loss. Everything runs on BNB Smart Chain testnet with test money.</p>
    <div class="wl-roles">
      <button class="wl-role" data-welcome="analyst"><b>I'm an analyst</b><span>Register and publish an encrypted signal</span></button>
      <button class="wl-role" data-welcome="follower"><b>I'm a follower</b><span>Subscribe and decrypt an analyst's levels</span></button>
      <button class="wl-role" data-welcome="track"><b>Just looking</b><span>See the public track record</span></button>
    </div>
    <p class="wl-foot">Built by DecFreedom on the Zama Protocol · BNB Privacy Hackathon</p>
  </div></div>`;
}

// ---- signal card
function levelsBlock(s: Signal) {
  const c = S.clear[s.id.toString()];
  if (c) return `<div class="lv clear"><span><i>Entry</i>${price(c.entry)}</span><span><i>Stop</i><b class="down">${price(c.stop)}</b></span><span><i>Target</i><b class="up">${price(c.target)}</b></span></div>`;
  return `<div class="lv"><span><i>Entry</i>●●●●</span><span><i>Stop</i>●●●●</span><span><i>Target</i>●●●●</span><em>FHE-encrypted</em></div>`;
}
function timeline(s: Signal) {
  const expired = s.expiresAt * 1000 < Date.now();
  const steps = [
    { t: 'Published', d: true, sub: when(s.publishedAt) },
    { t: 'Open', d: s.status > 0 || expired, sub: s.status === 0 && !expired ? left(s.expiresAt) : 'window closed' },
    { t: 'Sealed', d: s.status >= 1, sub: s.status >= 1 ? 'outcome → public' : 'after expiry' },
    { t: 'Verified', d: s.status === 2, sub: s.status === 2 ? RESULT[s.result] : 'KMS proof' },
  ];
  const cur = steps.findIndex((y) => !y.d);
  return `<ol class="tl">${steps.map((x, i) => `<li class="${x.d ? 'd' : ''} ${i === cur ? 'cur' : ''}"><b>${x.t}</b><span>${x.sub}</span></li>`).join('')}</ol>`;
}
function badge(s: Signal) {
  if (s.status === 2) return `<span class="tag ${s.result === 1 ? 'win' : s.result === 2 || s.result === 4 ? 'loss' : ''}">${RESULT[s.result]}</span>`;
  if (s.status === 1) return `<span class="tag open">Sealed · awaiting proof</span>`;
  return s.expiresAt * 1000 < Date.now() ? `<span class="tag">Expired · seal pending</span>` : `<span class="tag open">Open · ${left(s.expiresAt)}</span>`;
}
function signalCard(s: Signal, actions: string) {
  const an = S.analysts.find((a) => same(a.address, s.analyst));
  const mine = same(s.analyst, S.account);
  return `<article class="sig">
    <header>
      <div class="pair"><b>${esc(PAIR_NAMES[s.pair] ?? short(s.pair))}</b><span class="${s.isLong ? 'up' : 'down'}">${s.isLong ? 'LONG' : 'SHORT'}</span><span class="muted mono">#${s.id}</span></div>
      ${badge(s)}
    </header>
    <div class="who">${an ? esc(an.name) : short(s.analyst)}${mine ? ' <span class="tag you">you</span>' : ''} · <span class="muted">${ago(s.publishedAt)}</span> · <span class="muted">last price</span> <span class="mono">${price(s.lastPrice)}</span></div>
    ${levelsBlock(s)}
    ${timeline(s)}
    <div class="acts">${actions}${s.status === 2 ? `<a class="btn ghost sm" href="${EXPLORER}/address/${SIGNALS}#events" target="_blank" rel="noopener">on-chain proof ↗</a>` : ''}</div>
  </article>`;
}
const decryptBtn = (s: Signal) => (S.account ? `<button class="btn sm ${S.clear[s.id.toString()] ? 'ghost' : ''}" data-act="reveal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>${S.clear[s.id.toString()] ? 'Decrypted' : '🔓 Decrypt levels'}</button>` : '');
const list = (sigs: Signal[], acts: (s: Signal) => string, empty: string) => (sigs.length ? `<div class="sigs">${sigs.map((s) => signalCard(s, acts(s))).join('')}</div>` : `<div class="empty">${empty}</div>`);

// ---- analyst card
function analystCard(a: Analyst, ctx: 'track' | 'follow') {
  const settled = a.wins + a.losses;
  const hit = settled ? Math.round((a.wins / settled) * 100) : 0;
  const tot = a.wins + a.losses + a.notFilled + a.invalid || 1;
  const sub = subOf(a.address);
  const active = subActive(a.address);
  const mine = same(a.address, S.account);
  return `<article class="an ${active ? 'subbed' : ''}">
    <div class="an-top">
      <div class="av">${esc(a.name.slice(0, 1).toUpperCase())}</div>
      <div class="an-id"><b>${esc(a.name)}</b>${mine ? ' <span class="tag you">you</span>' : ''}${a.active ? '' : ' <span class="tag">inactive</span>'}<div class="muted mono">${short(a.address)}</div></div>
      <div class="an-hit ${settled ? (hit >= 50 ? 'up' : 'down') : 'muted'}">${settled ? hit + '%' : '—'}<small>hit rate</small></div>
    </div>
    <div class="bar"><i class="w" style="width:${(a.wins / tot) * 100}%"></i><i class="l" style="width:${(a.losses / tot) * 100}%"></i><i class="n" style="width:${(a.notFilled / tot) * 100}%"></i></div>
    <div class="an-stats"><span><b>${a.published}</b>published</span><span><b class="up">${a.wins}</b>wins</span><span><b class="down">${a.losses}</b>losses</span><span><b>${a.notFilled}</b>unfilled</span>${a.invalid ? `<span><b class="down">${a.invalid}</b>invalid</span>` : ''}<span><b>${formatUnits(a.fee, 6)}</b>cUSDt / 30 d</span></div>
    ${ctx === 'follow' && !mine ? `<div class="acts">
      ${active ? `<span class="tag ${sub?.paid === false ? 'loss' : 'win'}">Subscribed until ${when(sub!.until)}${sub?.paid === true ? ' · paid' : sub?.paid === false ? ' · NOT paid' : ''}</span>
        ${sub?.paid === undefined ? `<button class="btn ghost sm" data-act="checkPaid" data-a="${a.address}" ${S.busy ? 'disabled' : ''}>Verify payment</button>` : ''}` : ''}
      <button class="btn sm ${active ? 'ghost' : 'solid'}" data-act="subscribe" data-a="${a.address}" ${S.busy || !S.account ? 'disabled' : ''}>${active ? 'Renew' : 'Subscribe'} · ${formatUnits(a.fee, 6)} cUSDt</button>
    </div>` : ''}
    ${ctx === 'track' ? `<div class="acts"><button class="btn ghost sm" data-open="${a.address}">${same(S.openAnalyst, a.address) ? 'Hide history' : 'Signal history'}</button>${!mine && S.account ? `<button class="btn ghost sm" data-tab="follower">Follow</button>` : ''}</div>` : ''}
    ${ctx === 'track' && same(S.openAnalyst, a.address) ? list(S.signals.filter((s) => same(s.analyst, a.address)), decryptBtn, 'No signals yet.') : ''}
  </article>`;
}

// ---- views
function trackView() {
  return `<section class="grid two">${S.analysts.map((a) => analystCard(a, 'track')).join('') || '<div class="card empty">No analysts yet. Be the first: Publish tab.</div>'}</section>
    <section class="card" style="margin-top:14px"><h3>All signals</h3><p class="sub">Every signal is a public fact; its levels are not. Outcomes appear only after the Zama KMS proof is verified on-chain.</p>
    ${list(S.signals, decryptBtn, 'No signals yet.')}</section>`;
}

function analystView(m: Analyst | undefined) {
  const f = S.form;
  const mine = S.signals.filter((s) => same(s.analyst, S.account));
  const gate = !S.account ? `<div class="gate"><p>Connect your wallet to publish.</p><button class="btn solid" data-act="connect">Connect wallet</button></div>` : !onChain() ? `<div class="gate"><p>Switch to BNB Smart Chain Testnet.</p><button class="btn solid" data-act="switch">Switch network</button></div>` : '';
  return `${gate}<section class="grid two">
    <div class="card">
      ${m ? `<h3>${esc(m.name)}</h3><p class="sub">Registered analyst · fee ${formatUnits(m.fee, 6)} cUSDt / 30 days · ${m.published} published</p>
        <div class="an-stats"><span><b class="up">${m.wins}</b>wins</span><span><b class="down">${m.losses}</b>losses</span><span><b>${m.notFilled}</b>unfilled</span></div>`
      : `<h3>1 · Register as analyst</h3><p class="sub">Your name and fee are public. Your signals never are.</p>
        <div class="fields"><div class="field"><label>Public name</label><input data-reg="name" value="${esc(S.reg.name)}" placeholder="Helios" maxlength="32"></div>
        <div class="field"><label>Fee (cUSDt / 30 days)</label><input data-reg="fee" value="${esc(S.reg.fee)}" inputmode="decimal"></div></div>
        <button class="btn solid" data-act="register" ${S.busy || !S.account || !onChain() ? 'disabled' : ''}>Register</button>`}
    </div>
    <div class="card">
      <h3>${m ? 'Publish a confidential signal' : '2 · Publish a confidential signal'}</h3>
      <p class="sub">Prices in USD. The levels are encrypted in your browser before they leave it; the contract checks their consistency on ciphertexts and stores only handles.</p>
      <div class="fields">
        <div class="field"><label>Pair</label><select data-form="pair">${Object.keys(CFG.pairs).map((p) => `<option ${p === f.pair ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        <div class="field"><label>Direction</label><div class="seg"><button data-dir="1" class="long ${f.isLong ? 'on' : ''}">LONG</button><button data-dir="0" class="short ${!f.isLong ? 'on' : ''}">SHORT</button></div></div>
        <div class="field"><label>Expires in (hours)</label><input data-form="hours" value="${esc(f.hours)}" inputmode="decimal"></div>
      </div>
      <div class="fields">
        <div class="field"><label>Entry</label><input data-form="entry" value="${esc(f.entry)}" placeholder="e.g. 612.50" inputmode="decimal"></div>
        <div class="field"><label>Stop</label><input data-form="stop" value="${esc(f.stop)}" placeholder="${f.isLong ? 'below entry' : 'above entry'}" inputmode="decimal"></div>
        <div class="field"><label>Target</label><input data-form="target" value="${esc(f.target)}" placeholder="${f.isLong ? 'above entry' : 'below entry'}" inputmode="decimal"></div>
      </div>
      <button class="btn solid" data-act="publish" ${S.busy || !m ? 'disabled' : ''}>🔒 Encrypt & publish</button>
      ${!m ? '<p class="note">Register first (left).</p>' : '<p class="note">Encryption happens locally with no prompt; MetaMask asks once to send the transaction.</p>'}
    </div>
  </section>
  <section class="card" style="margin-top:14px"><h3>My signals</h3><p class="sub">You can always decrypt your own levels and close a signal early.</p>
    ${list(mine, (s) => `${decryptBtn(s)}${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Close now</button>` : ''}`, S.account ? 'You have not published yet.' : 'Connect your wallet to see your signals.')}</section>`;
}

function followerView() {
  const subbed = S.analysts.filter((a) => subActive(a.address));
  const followed = S.signals.filter((s) => subbed.some((a) => same(a.address, s.analyst)));
  return `<section class="card howto">
    <div><h3>Follow an analyst</h3><p class="sub">Three steps, all on testnet with test money.</p></div>
    <ol class="steps">
      <li><b>Get test tokens.</b> cUSDt is an ERC-7984 confidential token: even balances are encrypted. <button class="btn ghost sm" data-act="faucet" ${S.busy || !S.account ? 'disabled' : ''}>Faucet · 1,000 cUSDt</button></li>
      <li><b>Subscribe.</b> Two prompts: allow the contract to charge once, then pay. The amount moved is encrypted; the contract keeps an encrypted <i>paid</i> flag.</li>
      <li><b>Decrypt.</b> Open any signal of that analyst and press <b>Decrypt levels</b>. You sign one permit per session; the KMS re-encrypts the levels for your browser only.</li>
    </ol></section>
    <h3 class="h">Analysts</h3>
    <section class="grid two">${S.analysts.map((a) => analystCard(a, 'follow')).join('') || '<div class="card empty">No analysts yet.</div>'}</section>
    <h3 class="h">${subbed.length ? 'Signals from analysts you follow' : 'All signals'}</h3>
    <p class="sub">Without a paid subscription the decryption returns zeros, never the levels.</p>
    ${list(subbed.length ? followed : S.signals, decryptBtn, 'Nothing yet.')}`;
}

function keeperView() {
  const pending = S.signals.filter((s) => s.status !== 2);
  const isFeedOwner = same(S.feedOwner, S.account);
  return `<section class="grid two">
    <div class="card"><h3>How settlement works</h3>
      <ol class="steps">
        <li><b>Poke.</b> Anyone pushes the latest Chainlink price into a signal. The contract updates the encrypted <i>filled / target / stop</i> flags over the price range since the previous poke.</li>
        <li><b>Seal.</b> After expiry (or earlier, by the analyst) the encrypted outcome is computed and marked publicly decryptable.</li>
        <li><b>Finalize.</b> The KMS decryption and its signatures are submitted; <code>FHE.checkSignatures</code> verifies them on-chain and the score updates.</li>
      </ol>
      <p class="note">A permissionless keeper (GitHub Actions, every 10 min) does this automatically. The buttons below let anyone do it by hand.</p></div>
    <div class="card"><h3>DEMO/USD feed</h3><p class="sub">Owner-settable mock feed for live demos. BNB, BTC and ETH use real Chainlink aggregators on BSC testnet.</p>
      <div class="row"><div class="field"><label>New price (USD)</label><input data-demo value="${esc(S.demoPrice)}" placeholder="104.50" inputmode="decimal"></div>
      <button class="btn" data-act="demoPrice" style="margin-top:18px" ${S.busy || !isFeedOwner ? 'disabled' : ''}>Set price</button></div>
      <p class="note">${isFeedOwner ? 'You own the demo feed.' : 'Only the demo-feed owner can set it. Anyone can poke.'}</p></div>
  </section>
  <h3 class="h">Pending settlement</h3>
  ${list(pending, (s) => `
      ${s.status === 0 && s.expiresAt * 1000 > Date.now() ? `<button class="btn ghost sm" data-act="poke" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>Poke</button>` : ''}
      ${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>Seal</button>` : ''}
      ${s.status === 1 ? `<button class="btn sm solid" data-act="finalize" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>Finalize with KMS proof</button>` : ''}`, 'Everything is settled.')}`;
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
  const help = document.querySelector<HTMLElement>('[data-help]');
  if (help) help.onclick = () => { S.welcome = true; render(); };
  document.querySelectorAll<HTMLElement>('[data-open]').forEach((b) => (b.onclick = () => { S.openAnalyst = same(S.openAnalyst, b.dataset.open) ? undefined : (b.dataset.open as Address); render(); }));
  document.querySelectorAll<HTMLInputElement>('[data-form]').forEach((i) => (i.oninput = () => { (S.form as Record<string, unknown>)[i.dataset.form!] = i.value; }));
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

render();
void detectWallet().then(refresh).catch(fail);
window.setInterval(() => { if (!S.busy && !document.activeElement?.matches('input')) render(); }, 30000);
