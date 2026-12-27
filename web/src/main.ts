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
  deployedAt: string;
};
const SIGNALS = CFG.ConfidentialSignals;
const TOKEN = CFG.PaymentToken;
const PAIR_NAMES: Record<Hex, string> = {};
for (const name of Object.keys(CFG.pairs)) PAIR_NAMES[keccak256(toHex(name))] = name;
const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const EXPLORER = 'https://testnet.bscscan.com';
const DEPLOYED = SIGNALS !== '0x0000000000000000000000000000000000000000';

const STATUS = ['Open', 'Sealed', 'Finalized'] as const;
const RESULT = ['Pending', 'Win', 'Loss', 'Not filled', 'Invalid'] as const;

// ------------------------------------------------------------------ state
type Signal = {
  id: bigint;
  analyst: Address;
  pair: Hex;
  isLong: boolean;
  publishedAt: number;
  expiresAt: number;
  lastPrice: bigint;
  status: number;
  result: number;
  outcomeHandle: Hex;
};
type Analyst = { address: Address; name: string; fee: bigint; active: boolean; published: number; wins: number; losses: number; notFilled: number; invalid: number };

const S = {
  tab: 'track' as 'track' | 'analyst' | 'follower' | 'keeper',
  account: undefined as Address | undefined,
  wrongChain: false,
  signals: [] as Signal[],
  analysts: [] as Analyst[],
  me: undefined as Analyst | undefined,
  owner: undefined as Address | undefined,
  clear: {} as Record<string, { entry: bigint; stop: bigint; target: bigint }>, // decrypted levels per signal id
  subs: {} as Record<string, { until: number; paid?: boolean }>,
  busy: false,
  log: [] as { t: string; m: string; k?: 'ok' | 'err' }[],
  form: { pair: Object.keys(CFG.pairs)[0] ?? 'DEMO/USD', isLong: true, entry: '', stop: '', target: '', hours: '24' },
  reg: { name: '', fee: '10' },
  demoPrice: '',
};

const publicClient: PublicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
let wallet: WalletClient | undefined;

// ------------------------------------------------------------------ helpers
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const price = (p: bigint) => (Number(p) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 4 });
const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { hour12: false }).slice(0, 17);
const log = (m: string, k?: 'ok' | 'err') => {
  S.log.unshift({ t: new Date().toLocaleTimeString('en-GB'), m, k });
  S.log = S.log.slice(0, 60);
  render();
};
const fail = (e: unknown) => {
  const msg = (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message ?? String(e);
  log(msg.split('\n')[0].slice(0, 220), 'err');
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

async function run(label: string, fn: () => Promise<void>) {
  if (S.busy) return;
  S.busy = true;
  render();
  try {
    await fn();
  } catch (e) {
    fail(e);
  } finally {
    S.busy = false;
    render();
  }
  void (label);
}

async function tx(hash: Hex, label: string) {
  log(`${label}: ${short(hash)} … waiting`);
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted`);
  log(`${label} confirmed (block ${r.blockNumber})`, 'ok');
}

// ------------------------------------------------------------------ wallet
async function connect() {
  const eth = (window as unknown as { ethereum?: Parameters<typeof custom>[0] }).ethereum;
  if (!eth) return log('No wallet found. Install MetaMask or open this page inside a wallet browser.', 'err');
  wallet = createWalletClient({ chain: bscTestnet, transport: custom(eth) });
  const [acc] = await wallet.requestAddresses();
  S.account = acc;
  const id = await wallet.getChainId();
  S.wrongChain = id !== bscTestnet.id;
  if (S.wrongChain) {
    try {
      await wallet.switchChain({ id: bscTestnet.id });
      S.wrongChain = false;
    } catch {
      try {
        await wallet.addChain({ chain: bscTestnet });
        S.wrongChain = false;
      } catch (e) {
        fail(e);
      }
    }
  }
  (eth as unknown as { on?: (ev: string, cb: () => void) => void }).on?.('accountsChanged', () => location.reload());
  (eth as unknown as { on?: (ev: string, cb: () => void) => void }).on?.('chainChanged', () => location.reload());
  log(`Connected ${short(acc)} on BSC testnet`, 'ok');
  await refresh();
}

function w(): WalletClient {
  if (!wallet || !S.account) throw new Error('Connect your wallet first');
  if (S.wrongChain) throw new Error('Switch MetaMask to BSC testnet (chain 97)');
  return wallet;
}

// ------------------------------------------------------------------ reads
const signalsC = { address: SIGNALS, abi: signalsAbi } as const;

async function refresh() {
  if (!DEPLOYED) return;
  const [count, aCount, owner] = await Promise.all([
    publicClient.readContract({ ...signalsC, functionName: 'signalCount' }),
    publicClient.readContract({ ...signalsC, functionName: 'analystCount' }),
    publicClient.readContract({ ...signalsC, functionName: 'owner' }),
  ]);
  S.owner = owner;
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
  const raws = await publicClient.multicall({
    contracts: ids.map((id) => ({ ...signalsC, functionName: 'getSignal', args: [id] })),
    allowFailure: false,
  });
  S.signals = raws
    .map((r, i) => {
      const [analyst, pair, isLong, publishedAt, expiresAt, lastPrice, status, result, outcomeHandle] = r as unknown as [
        Address, Hex, boolean, number, number, bigint, number, number, Hex,
      ];
      return { id: ids[i], analyst, pair, isLong, publishedAt: Number(publishedAt), expiresAt: Number(expiresAt), lastPrice, status, result, outcomeHandle };
    })
    .reverse();

  const addrs = (await publicClient.multicall({
    contracts: Array.from({ length: Number(aCount) }, (_, i) => ({ ...signalsC, functionName: 'analystList', args: [BigInt(i)] })),
    allowFailure: false,
  })) as Address[];
  const infos = (await publicClient.multicall({
    contracts: addrs.map((a) => ({ ...signalsC, functionName: 'analysts', args: [a] })),
    allowFailure: false,
  })) as unknown as [string, bigint, boolean, number, number, number, number, number][];
  S.analysts = infos.map((x, i) => ({
    address: addrs[i], name: x[0], fee: x[1], active: x[2], published: x[3], wins: x[4], losses: x[5], notFilled: x[6], invalid: x[7],
  }));
  S.me = S.account ? S.analysts.find((a) => a.address.toLowerCase() === S.account!.toLowerCase()) : undefined;

  if (S.account) {
    const subs = (await publicClient.multicall({
      contracts: S.analysts.map((a) => ({ ...signalsC, functionName: 'subscriptionOf', args: [S.account!, a.address] })),
      allowFailure: false,
    })) as unknown as [number, Hex][];
    S.analysts.forEach((a, i) => {
      const prev = S.subs[a.address.toLowerCase()];
      S.subs[a.address.toLowerCase()] = { until: Number(subs[i][0]), paid: prev?.paid };
    });
  }
  render();
}

// ------------------------------------------------------------------ actions
async function register() {
  const wallet = w();
  const fee = parseUnits(S.reg.fee || '0', 6);
  const hash = await wallet.writeContract({ ...signalsC, functionName: 'registerAnalyst', args: [S.reg.name.trim(), fee], account: S.account!, chain: bscTestnet });
  await tx(hash, 'Register analyst');
  await refresh();
}

async function publish() {
  const wallet = w();
  const f = S.form;
  const toP = (v: string) => BigInt(Math.round(parseFloat(v) * 1e8));
  const [entry, stop, target] = [toP(f.entry), toP(f.stop), toP(f.target)];
  if (![entry, stop, target].every((x) => x > 0n)) throw new Error('Enter entry, stop and target');
  log('Encrypting levels in your browser (FHE)…');
  const { handles, inputProof } = await encryptUint64s(publicClient, SIGNALS, S.account!, [entry, stop, target]);
  const duration = Math.round(parseFloat(f.hours || '24') * 3600);
  const hash = await wallet.writeContract({
    ...signalsC, functionName: 'publishSignal',
    args: [keccak256(toHex(f.pair)), f.isLong, duration, handles[0], handles[1], handles[2], inputProof],
    account: S.account!, chain: bscTestnet,
  });
  await tx(hash, 'Publish signal');
  S.form.entry = S.form.stop = S.form.target = '';
  await refresh();
}

async function faucet() {
  const wallet = w();
  const hash = await wallet.writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'faucet', account: S.account!, chain: bscTestnet });
  await tx(hash, 'Faucet 1,000 cUSDt');
}

async function subscribe(analyst: Address) {
  const wallet = w();
  const until = Math.floor(Date.now() / 1000) + 3600;
  const h1 = await wallet.writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'setOperator', args: [SIGNALS, until], account: S.account!, chain: bscTestnet });
  await tx(h1, 'Approve operator (1h)');
  const h2 = await wallet.writeContract({ ...signalsC, functionName: 'subscribe', args: [analyst], account: S.account!, chain: bscTestnet });
  await tx(h2, 'Subscribe');
  await refresh();
}

async function checkPaid(analyst: Address) {
  const wallet = w();
  const [, paidHandle] = await publicClient.readContract({ ...signalsC, functionName: 'subscriptionOf', args: [S.account!, analyst] });
  const [paid] = await userDecrypt(publicClient, wallet, S.account!, SIGNALS, [paidHandle]);
  S.subs[analyst.toLowerCase()] = { ...S.subs[analyst.toLowerCase()], paid: Boolean(paid) };
  log(`Payment flag for ${short(analyst)}: ${paid ? 'paid' : 'NOT paid'}`, paid ? 'ok' : 'err');
}

async function reveal(sig: Signal) {
  const wallet = w();
  let handles: [Hex, Hex, Hex];
  if (sig.analyst.toLowerCase() === S.account!.toLowerCase()) {
    const h = await publicClient.readContract({ ...signalsC, functionName: 'getSignalHandles', args: [sig.id] });
    handles = [h[0], h[1], h[2]];
  } else {
    const hash = await wallet.writeContract({ ...signalsC, functionName: 'viewSignal', args: [sig.id], account: S.account!, chain: bscTestnet });
    await tx(hash, 'Request view');
    const v = await publicClient.readContract({ ...signalsC, functionName: 'viewOf', args: [sig.id, S.account!] });
    handles = [v.entry, v.stop, v.target];
  }
  log('Decrypting with your permit…');
  const [entry, stop, target] = (await userDecrypt(publicClient, wallet, S.account!, SIGNALS, handles)) as bigint[];
  S.clear[sig.id.toString()] = { entry, stop, target };
  log(entry === 0n ? 'Levels decrypt to 0: the subscription did not pay' : 'Levels decrypted', entry === 0n ? 'err' : 'ok');
}

async function poke(id: bigint) {
  const wallet = w();
  const hash = await wallet.writeContract({ ...signalsC, functionName: 'poke', args: [id], account: S.account!, chain: bscTestnet });
  await tx(hash, `Poke #${id}`);
  await refresh();
}

async function seal(id: bigint) {
  const wallet = w();
  const hash = await wallet.writeContract({ ...signalsC, functionName: 'seal', args: [id], account: S.account!, chain: bscTestnet });
  await tx(hash, `Seal #${id}`);
  await refresh();
}

async function finalize(sig: Signal) {
  const wallet = w();
  log('Fetching KMS public decryption + proof…');
  const d = await publicDecryptWithProof(publicClient, sig.outcomeHandle);
  log(`KMS says: ${RESULT[Number(d.clear)]}. Submitting proof on-chain…`);
  const hash = await wallet.writeContract({
    ...signalsC, functionName: 'finalize', args: [sig.id, d.handlesList, d.abiEncodedCleartexts, d.decryptionProof], account: S.account!, chain: bscTestnet,
  });
  await tx(hash, `Finalize #${sig.id}`);
  await refresh();
}

async function setDemoPrice() {
  const wallet = w();
  const p = BigInt(Math.round(parseFloat(S.demoPrice) * 1e8));
  const hash = await wallet.writeContract({ address: CFG.DemoFeed, abi: feedAbi, functionName: 'setAnswer', args: [p], account: S.account!, chain: bscTestnet });
  await tx(hash, `DEMO/USD = ${S.demoPrice}`);
  await refresh();
}

// ------------------------------------------------------------------ render
function render() {
  const app = $('#app');
  app.innerHTML = `
    ${top()}
    ${hero()}
    <nav class="tabs">
      ${(['track', 'analyst', 'follower', 'keeper'] as const).map((t) => `<button class="tab ${S.tab === t ? 'on' : ''}" data-tab="${t}">${{ track: 'Track record', analyst: 'Analyst', follower: 'Follower', keeper: 'Keeper & settlement' }[t]}</button>`).join('')}
    </nav>
    ${!DEPLOYED ? `<div class="card"><h3>Not deployed yet</h3><p class="sub">Run <code>npm run deploy:bscTestnet</code> and rebuild the web app.</p></div>` : ''}
    ${S.tab === 'track' ? trackView() : S.tab === 'analyst' ? analystView() : S.tab === 'follower' ? followerView() : keeperView()}
    <div class="log">${S.log.length ? S.log.map((l) => `<div class="${l.k ?? ''}"><span class="t">${l.t}</span>${esc(l.m)}</div>`).join('') : '<div class="muted">Activity log</div>'}</div>
    <footer>
      <span>Confidential Signals · DecFreedom · BNB Privacy Hackathon, Zama track</span>
      <span>Contract <a class="mono" href="${EXPLORER}/address/${SIGNALS}" target="_blank" rel="noopener">${short(SIGNALS)}</a></span>
      <span>Token <a class="mono" href="${EXPLORER}/address/${TOKEN}" target="_blank" rel="noopener">${short(TOKEN)}</a></span>
      <span><a href="https://github.com/CyberSecureAID/decfreedom-confidential-signals" target="_blank" rel="noopener">Source</a></span>
    </footer>`;
  bind();
}

function top() {
  return `<header class="top">
    <div class="brand"><span class="mark"><svg width="18" height="18" viewBox="0 0 32 32"><path d="M8 22 L14 12 L19 18 L24 9" fill="none" stroke="#E8B84B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      <div>Confidential Signals<small>DecFreedom · BNB Smart Chain testnet · Zama FHE</small></div></div>
    <span class="sp"></span>
    ${S.account
      ? `<span class="pill ${S.wrongChain ? 'warn' : ''}"><span class="dot"></span>${S.wrongChain ? 'Wrong network' : short(S.account)}</span>`
      : `<button class="btn solid" data-act="connect">Connect wallet</button>`}
    <button class="btn ghost sm" data-act="refresh" ${S.busy ? 'disabled' : ''}>↻</button>
  </header>`;
}

function hero() {
  const total = S.analysts.reduce((n, a) => n + a.wins + a.losses, 0);
  const wins = S.analysts.reduce((n, a) => n + a.wins, 0);
  return `<section class="hero">
    <div>
      <h1>Verifiable track records, <em>without revealing the strategy</em>.</h1>
      <p>Analysts publish signals whose entry, stop and target are encrypted with fully homomorphic encryption. Only paying followers can decrypt them. The contract settles each signal on the encrypted levels and publishes only the outcome, verified by the Zama KMS.</p>
    </div>
    <div class="facts">
      <div class="fact"><b>${S.signals.length}</b><span>signals on-chain</span></div>
      <div class="fact"><b>${S.analysts.length}</b><span>analysts</span></div>
      <div class="fact"><b>${total ? Math.round((wins / total) * 100) : 0}%</b><span>hit rate (settled)</span></div>
      <div class="fact"><b>0</b><span>levels ever revealed publicly</span></div>
    </div>
  </section>`;
}

function scoreCard(a: Analyst) {
  const settled = a.wins + a.losses;
  const hit = settled ? Math.round((a.wins / settled) * 100) : 0;
  const tot = a.wins + a.losses + a.notFilled + a.invalid || 1;
  const sub = S.subs[a.address.toLowerCase()];
  const active = sub && sub.until * 1000 > Date.now();
  return `<div class="card">
    <div class="row" style="justify-content:space-between">
      <div><h3>${esc(a.name)} ${a.active ? '' : '<span class="tag">inactive</span>'}</h3>
        <p class="sub"><span class="mono">${short(a.address)}</span> · fee ${formatUnits(a.fee, 6)} cUSDt / 30d · ${a.published} published</p></div>
      <div class="score"><b class="${hit >= 50 ? 'up' : settled ? 'down' : 'muted'}">${settled ? hit + '%' : '—'}</b><span class="muted">${a.wins}W · ${a.losses}L · ${a.notFilled} unfilled${a.invalid ? ` · <span class="down">${a.invalid} invalid</span>` : ''}</span></div>
    </div>
    <div class="bar"><i class="w" style="width:${(a.wins / tot) * 100}%"></i><i class="l" style="width:${(a.losses / tot) * 100}%"></i><i class="n" style="width:${(a.notFilled / tot) * 100}%"></i></div>
    ${S.tab === 'follower' ? `<div class="row" style="margin-top:12px">
      ${active ? `<span class="tag ${sub.paid === false ? 'loss' : 'open'}">subscribed until ${when(sub.until)}${sub.paid === true ? ' · paid' : sub.paid === false ? ' · NOT paid' : ''}</span>
        <button class="btn ghost sm" data-act="checkPaid" data-a="${a.address}">Check payment flag</button>` : ''}
      <button class="btn sm" data-act="subscribe" data-a="${a.address}" ${S.busy ? 'disabled' : ''}>${active ? 'Renew' : 'Subscribe'} · ${formatUnits(a.fee, 6)} cUSDt</button>
    </div>` : ''}
  </div>`;
}

function signalRow(s: Signal, actions: string) {
  const c = S.clear[s.id.toString()];
  const mine = S.account && s.analyst.toLowerCase() === S.account.toLowerCase();
  const an = S.analysts.find((a) => a.address.toLowerCase() === s.analyst.toLowerCase());
  const st = s.status === 2 ? `<span class="tag ${s.result === 1 ? 'win' : s.result === 2 ? 'loss' : ''}">${RESULT[s.result]}</span>`
    : s.status === 1 ? `<span class="tag open">Sealed · awaiting proof</span>`
    : s.expiresAt * 1000 < Date.now() ? `<span class="tag">Expired · seal pending</span>` : `<span class="tag open">Open</span>`;
  const lv = c
    ? `<span class="enc clear">${price(c.entry)} / ${price(c.stop)} / ${price(c.target)}</span>`
    : `<span class="enc" title="FHE-encrypted">●●●● / ●●●● / ●●●●</span>`;
  return `<tr>
    <td class="mono">#${s.id}</td>
    <td><b>${esc(PAIR_NAMES[s.pair] ?? short(s.pair))}</b> <span class="${s.isLong ? 'up' : 'down'}">${s.isLong ? 'LONG' : 'SHORT'}</span><div class="muted" style="font-size:11.5px">${an ? esc(an.name) : short(s.analyst)}${mine ? ' (you)' : ''}</div></td>
    <td>${lv}<div class="muted" style="font-size:11px">entry / stop / target</div></td>
    <td>${st}</td>
    <td class="mono muted">${when(s.publishedAt)}<br>→ ${when(s.expiresAt)}</td>
    <td class="mono">${price(s.lastPrice)}</td>
    <td><div class="row">${actions}</div></td>
  </tr>`;
}

function table(rows: string) {
  return rows
    ? `<table class="tbl"><thead><tr><th>#</th><th>Signal</th><th>Levels</th><th>Status</th><th>Window</th><th>Last price</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : `<div class="empty">No signals yet.</div>`;
}

function trackView() {
  return `<div class="grid two">${S.analysts.map(scoreCard).join('') || '<div class="card empty">No analysts registered yet.</div>'}</div>
    <div class="card" style="margin-top:14px"><h3>All signals</h3><p class="sub">Every signal is public as a fact. Its levels are not. Outcomes are written only after the Zama KMS proof is verified on-chain.</p>
    ${table(S.signals.map((s) => signalRow(s, s.status === 2 ? `<a class="btn ghost sm" href="${EXPLORER}/address/${SIGNALS}#events" target="_blank" rel="noopener">proof ↗</a>` : '')).join(''))}</div>`;
}

function analystView() {
  const f = S.form;
  const mine = S.signals.filter((s) => S.account && s.analyst.toLowerCase() === S.account.toLowerCase());
  return `<div class="grid two">
    <div class="card">
      ${S.me ? `<h3>${esc(S.me.name)}</h3><p class="sub">Registered analyst · fee ${formatUnits(S.me.fee, 6)} cUSDt / 30 days</p>` : `<h3>Register as analyst</h3><p class="sub">One transaction. Your name and fee are public; your signals never are.</p>
        <div class="fields"><div class="field"><label>Name</label><input data-reg="name" value="${esc(S.reg.name)}" placeholder="Helios"></div>
        <div class="field"><label>Fee (cUSDt / 30d)</label><input data-reg="fee" value="${esc(S.reg.fee)}" inputmode="decimal"></div></div>
        <button class="btn solid" data-act="register" ${S.busy || !S.account ? 'disabled' : ''}>Register</button>`}
    </div>
    <div class="card">
      <h3>Publish a confidential signal</h3>
      <p class="sub">Levels are encrypted in your browser before they leave it. The contract checks consistency on ciphertexts and stores only handles.</p>
      <div class="fields">
        <div class="field"><label>Pair</label><select data-form="pair">${Object.keys(CFG.pairs).map((p) => `<option ${p === f.pair ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        <div class="field"><label>Direction</label><div class="seg"><button data-dir="1" class="long ${f.isLong ? 'on' : ''}">LONG</button><button data-dir="0" class="short ${!f.isLong ? 'on' : ''}">SHORT</button></div></div>
        <div class="field"><label>Expires in (hours)</label><input data-form="hours" value="${esc(f.hours)}" inputmode="decimal"></div>
      </div>
      <div class="fields">
        <div class="field"><label>Entry</label><input data-form="entry" value="${esc(f.entry)}" placeholder="100.00" inputmode="decimal"></div>
        <div class="field"><label>Stop</label><input data-form="stop" value="${esc(f.stop)}" placeholder="${f.isLong ? '95.00' : '105.00'}" inputmode="decimal"></div>
        <div class="field"><label>Target</label><input data-form="target" value="${esc(f.target)}" placeholder="${f.isLong ? '110.00' : '90.00'}" inputmode="decimal"></div>
      </div>
      <button class="btn solid" data-act="publish" ${S.busy || !S.me ? 'disabled' : ''}>🔒 Encrypt & publish</button>
      ${!S.me ? '<p class="note">Register first.</p>' : ''}
    </div>
  </div>
  <div class="card" style="margin-top:14px"><h3>My signals</h3><p class="sub">You can always decrypt your own levels, and close a signal early.</p>
    ${table(mine.map((s) => signalRow(s, `<button class="btn ghost sm" data-act="reveal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Decrypt</button>${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Close now</button>` : ''}`)).join(''))}</div>`;
}

function followerView() {
  return `<div class="card" style="margin-bottom:14px"><h3>Follow an analyst</h3>
    <ol class="steps">
      <li>Get test tokens: <button class="btn ghost sm" data-act="faucet" ${S.busy || !S.account ? 'disabled' : ''}>Faucet 1,000 cUSDt</button> <span class="muted">(ERC-7984 confidential token, balances are encrypted too)</span></li>
      <li>Subscribe below. Two transactions: allow the contract as operator for one hour, then pay. The amount moved is encrypted; the contract stores an encrypted <i>paid</i> flag.</li>
      <li>Open any signal of that analyst and press <b>Decrypt</b>. You sign one EIP-712 permit per session; the KMS re-encrypts the levels for your browser only.</li>
    </ol></div>
    <div class="grid two">${S.analysts.map(scoreCard).join('') || '<div class="card empty">No analysts yet.</div>'}</div>
    <div class="card" style="margin-top:14px"><h3>Signals</h3><p class="sub">Without a paid subscription the decryption returns zeros, never the levels.</p>
    ${table(S.signals.map((s) => signalRow(s, `<button class="btn ghost sm" data-act="reveal" data-id="${s.id}" ${S.busy || !S.account ? 'disabled' : ''}>Decrypt</button>`)).join(''))}</div>`;
}

function keeperView() {
  const isOwner = S.account && S.owner && S.account.toLowerCase() === S.owner.toLowerCase();
  return `<div class="grid two">
    <div class="card"><h3>How settlement works</h3>
      <ol class="steps">
        <li><b>Poke</b>: anyone pushes the latest feed price into a signal. The contract updates encrypted <i>filled / target / stop</i> flags over the price range since the previous poke.</li>
        <li><b>Seal</b>: after expiry (or by the analyst at any time) the encrypted outcome is computed and marked publicly decryptable.</li>
        <li><b>Finalize</b>: the browser fetches the KMS decryption with its signatures and submits them; <code>FHE.checkSignatures</code> verifies them on-chain and the score updates.</li>
      </ol></div>
    <div class="card"><h3>DEMO/USD feed</h3><p class="sub">Owner-settable mock feed for live demos. Real pairs use Chainlink aggregators on BSC testnet.</p>
      <div class="row"><div class="field"><label>New price</label><input data-demo value="${esc(S.demoPrice)}" placeholder="104.50" inputmode="decimal"></div>
      <button class="btn" data-act="demoPrice" style="margin-top:18px" ${S.busy || !S.account ? 'disabled' : ''}>Set price</button></div>
      <p class="note">${isOwner ? 'You own the demo feed.' : 'Only the feed owner can set it; anyone can poke.'}</p></div>
  </div>
  <div class="card" style="margin-top:14px"><h3>Open & sealed signals</h3>
    ${table(S.signals.filter((s) => s.status !== 2).map((s) => signalRow(s, `
      ${s.status === 0 && s.expiresAt * 1000 > Date.now() ? `<button class="btn ghost sm" data-act="poke" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Poke</button>` : ''}
      ${s.status === 0 ? `<button class="btn ghost sm" data-act="seal" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Seal</button>` : ''}
      ${s.status === 1 ? `<button class="btn sm" data-act="finalize" data-id="${s.id}" ${S.busy ? 'disabled' : ''}>Finalize with KMS proof</button>` : ''}`)).join(''))}</div>`;
}

// ------------------------------------------------------------------ events
function bind() {
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab as typeof S.tab; render(); }));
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
      const map: Record<string, () => Promise<void>> = {
        connect, refresh, register, publish, faucet,
        subscribe: () => subscribe(a!), checkPaid: () => checkPaid(a!),
        reveal: () => reveal(sig!), poke: () => poke(id!), seal: () => seal(id!), finalize: () => finalize(sig!), demoPrice: setDemoPrice,
      };
      void run(act, map[act]);
    };
  });
}

render();
void refresh().catch(fail);
