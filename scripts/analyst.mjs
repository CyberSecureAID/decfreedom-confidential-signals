// Demo analyst "Orion": publishes two signals a day with a transparent, rule-based method.
// No performance claim. Rule (documented in README):
//   direction = 24h momentum on Binance spot (last close vs 24h mean), entry = exact feed price,
//   stop = 1 x ATR(1h, 24 bars) against, target = 1.5 x ATR in favour, duration 24h.
//   Pairs: BNB/USD always, plus the strongest trend among BTC/USD, ETH/USD, SOL/USDT.
// Usage: ANALYST_PRIVATE_KEY=0x... node scripts/analyst.mjs            (GitHub Actions: signals.yml)
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBsc, sepolia as zamaSepolia, defineFhevmChain } from '@fhevm/sdk/chains';

const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const feedAbi = [{ type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] }];
const NAME = process.env.ANALYST_NAME ?? 'Orion';
// ANALYST_PAIR fuerza UNA sola moneda para este analista (coherente con su track record):
//   Atlas -> DOT/USDT, Orion -> LINK/USDT. Sin ANALYST_PAIR mantiene el comportamiento anterior.
const ONLY = process.env.ANALYST_PAIR || '';
const SYMS = { 'BNB/USD': 'BNBUSDT', 'BTC/USD': 'BTCUSDT', 'ETH/USD': 'ETHUSDT', 'SOL/USDT': 'SOLUSDT', 'DOT/USDT': 'DOTUSDT', 'LINK/USDT': 'LINKUSDT' };
const HOURS = Number(process.env.SIGNAL_HOURS ?? 24);
const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);

const account = privateKeyToAccount(process.env.ANALYST_PRIVATE_KEY ?? process.env.KEEPER_PRIVATE_KEY);
const rpc = process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const pc = createPublicClient({ chain: bscTestnet, transport: http(rpc) });
const wc = createWalletClient({ chain: bscTestnet, transport: http(rpc), account });
const C = { address: dep.ConfidentialSignals, abi };

async function klines(sym, interval, limit) {
  const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`);
  if (!r.ok) throw new Error(`binance ${sym} ${r.status}`);
  return (await r.json()).map((k) => ({ o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
}
function analyse(rows) {
  const closes = rows.map((r) => r.c); const last = closes[closes.length - 1];
  const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
  const tr = rows.slice(1).map((r, i) => Math.max(r.h - r.l, Math.abs(r.h - rows[i].c), Math.abs(r.l - rows[i].c)));
  const atr = tr.reduce((a, b) => a + b, 0) / tr.length;
  return { last, mean, atr, strength: Math.abs(last - mean) / atr, isLong: last >= mean };
}

const [count, aCount] = await Promise.all([pc.readContract({ ...C, functionName: 'signalCount' }), pc.readContract({ ...C, functionName: 'analystCount' })]);
const analysts = aCount ? (await pc.multicall({ contracts: Array.from({ length: Number(aCount) }, (_, i) => ({ ...C, functionName: 'analystList', args: [BigInt(i)] })), allowFailure: false })) : [];
if (!analysts.map((a) => a.toLowerCase()).includes(account.address.toLowerCase())) {
  const h = await wc.writeContract({ ...C, functionName: 'registerAnalyst', args: [NAME, parseUnits('10', 6)] });
  await pc.waitForTransactionReceipt({ hash: h }); log(`registered analyst ${NAME} (${account.address})`);
}
// one run per 12h window: skip if this analyst already published in the last 10h
const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
const mine = ids.length ? (await pc.multicall({ contracts: ids.map((id) => ({ ...C, functionName: 'getSignal', args: [id] })), allowFailure: false })).filter((s) => s[0].toLowerCase() === account.address.toLowerCase()) : [];
const lastPub = mine.reduce((m, s) => Math.max(m, Number(s[3])), 0);
if (!process.env.FORCE && Date.now() / 1000 - lastPub < 10 * 3600) { log(`last signal ${Math.round((Date.now() / 1000 - lastPub) / 60)} min ago, nothing to do`); process.exit(0); }

const needed = ONLY ? [ONLY] : Object.keys(SYMS);
const stats = {};
for (const pair of needed) stats[pair] = analyse(await klines(SYMS[pair], '1h', 25));
const picks = ONLY ? [ONLY] : ['BNB/USD', ['BTC/USD', 'ETH/USD', 'SOL/USDT'].sort((a, b) => stats[b].strength - stats[a].strength)[0]];
log('picks ' + picks.map((p) => `${p} ${stats[p].isLong ? 'LONG' : 'SHORT'} strength=${stats[p].strength.toFixed(2)} atr=${stats[p].atr.toFixed(4)}`).join(' | '));

if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
await initFhevmRuntime();
const chain = process.env.RELAYER_URL ? defineFhevmChain({ ...zamaBsc, fhevm: { ...zamaBsc.fhevm, relayerUrl: process.env.RELAYER_URL } }) : zamaBsc;
const sep = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
const fhe = createFhevmClient({ publicClient: pc, chain, options: { keyVerification: { chain: zamaSepolia, client: sep } } });
await fhe.ready;

for (const pair of picks) {
  const st = stats[pair];
  const feedPrice = (await pc.readContract({ address: dep.pairs[pair], abi: feedAbi, functionName: 'latestRoundData' }))[1]; // 8 decimals, exact
  const entry = Number(feedPrice) / 1e8;
  const stop = st.isLong ? entry - st.atr : entry + st.atr;
  const target = st.isLong ? entry + 1.5 * st.atr : entry - 1.5 * st.atr;
  const P = (x) => BigInt(Math.round(x * 1e8));
  const vals = [feedPrice, P(stop), P(target)];
  const enc = await fhe.encryptValues({ values: vals.map((value) => ({ type: 'euint64', value })), contractAddress: dep.ConfidentialSignals, userAddress: account.address });
  const hash = await wc.writeContract({ ...C, functionName: 'publishSignal', args: [keccak256(toHex(pair)), st.isLong, HOURS * 3600, enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof] });
  const rc = await pc.waitForTransactionReceipt({ hash });
  log(`${pair} ${st.isLong ? 'LONG' : 'SHORT'} entry=${entry} stop=${stop.toFixed(4)} target=${target.toFixed(4)} ${HOURS}h -> ${rc.status} ${hash}`);
}
process.exit(0);
