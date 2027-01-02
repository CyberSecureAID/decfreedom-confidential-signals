// Permissionless keeper: pokes open signals when the feed moved, seals expired ones and
// finalizes sealed ones with the KMS public-decryption proof. Anyone can run it; it holds no
// privilege. Used by .github/workflows/keeper.yml every 10 minutes on BSC testnet.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBsc, sepolia as zamaSepolia, defineFhevmChain } from '@fhevm/sdk/chains';

const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const FEED_ABI = [
  { type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
];
const RPC = process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const account = privateKeyToAccount(process.env.KEEPER_PRIVATE_KEY ?? process.env.DEPLOYER_PRIVATE_KEY);
const pc = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
const wc = createWalletClient({ chain: bscTestnet, transport: http(RPC), account });
const C = { address: dep.ConfidentialSignals, abi };
const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);
const now = () => Math.floor(Date.now() / 1000);

let fhe;
async function fhevm() {
  if (fhe) return fhe;
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
  await initFhevmRuntime();
  const chain = process.env.RELAYER_URL ? defineFhevmChain({ ...zamaBsc, fhevm: { ...zamaBsc.fhevm, relayerUrl: process.env.RELAYER_URL } }) : zamaBsc;
  const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
  fhe = createFhevmClient({ publicClient: pc, chain, options: { keyVerification: { chain: zamaSepolia, client: sepoliaClient } } });
  await fhe.ready;
  return fhe;
}

async function send(fn, args, label) {
  try {
    const hash = await wc.writeContract({ ...C, functionName: fn, args });
    const r = await pc.waitForTransactionReceipt({ hash });
    log(`${label}: ${r.status} ${hash}`);
    return r.status === 'success';
  } catch (e) {
    log(`${label}: ${(e.shortMessage ?? e.message).split('\n')[0]}`);
    return false;
  }
}

// 1) Mirror Binance spot into the testnet market feeds (owned by the keeper). Mainnet uses Chainlink directly.
const SYMBOLS = { 'BNB/USDT': 'BNBUSDT', 'BTC/USDT': 'BTCUSDT', 'ETH/USDT': 'ETHUSDT', 'SOL/USDT': 'SOLUSDT', 'DOT/USDT': 'DOTUSDT', 'LINK/USDT': 'LINKUSDT' };
const MARKET_ABI = [
  { type: 'function', name: 'setAnswer', stateMutability: 'nonpayable', inputs: [{ type: 'int256' }], outputs: [] },
  { type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] },
];
try {
  const base = process.env.BINANCE_URL ?? 'https://data-api.binance.vision';
  const res = await fetch(`${base}/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(Object.values(SYMBOLS)))}`);
  const tickers = Object.fromEntries((await res.json()).map((x) => [x.symbol, parseFloat(x.price)]));
  for (const [pair, sym] of Object.entries(SYMBOLS)) {
    const feed = dep.marketFeeds?.[pair];
    const px = tickers[sym];
    if (!feed || !px) continue;
    const [, cur] = await pc.readContract({ address: feed, abi: MARKET_ABI, functionName: 'latestRoundData' });
    const next = BigInt(Math.round(px * 1e8));
    const drift = Number(next - cur) / Number(cur || 1n);
    if (Math.abs(drift) >= 0.0002) {
      const hash = await wc.writeContract({ address: feed, abi: MARKET_ABI, functionName: 'setAnswer', args: [next] });
      await pc.waitForTransactionReceipt({ hash });
      log(`feed ${pair} = ${px} (${(drift * 100).toFixed(2)}%)`);
    }
  }
} catch (e) { log(`market feeds skipped: ${e.message}`); }

// 2) Settlement
const count = Number(await pc.readContract({ ...C, functionName: 'signalCount' }));
log(`signals=${count} keeper=${account.address}`);
let actions = 0;
for (let id = 0n; id < BigInt(count); id++) {
  const s = await pc.readContract({ ...C, functionName: 'getSignal', args: [id] });
  const [, pair, , , expiresAt, lastPrice, status] = s;
  if (status === 2) continue;
  if (status === 1) {
    const f = await fhevm();
    const pub = await f.decryptPublicValuesWithSignatures({ encryptedValues: [s[8]] });
    log(`#${id} KMS outcome=${pub.clearValues[0].value}`);
    if (await send('finalize', [id, [...pub.checkSignaturesArgs.handlesList], pub.checkSignaturesArgs.abiEncodedCleartexts, pub.checkSignaturesArgs.decryptionProof], `#${id} finalize`)) actions++;
    continue;
  }
  if (Number(expiresAt) < now()) {
    if (await send('seal', [id], `#${id} seal (expired)`)) actions++;
    continue;
  }
  const feed = await pc.readContract({ ...C, functionName: 'feeds', args: [pair] });
  const [, answer, , updatedAt] = await pc.readContract({ address: feed, abi: FEED_ABI, functionName: 'latestRoundData' });
  const dec = await pc.readContract({ address: feed, abi: FEED_ABI, functionName: 'decimals' });
  const price = dec > 8 ? answer / 10n ** BigInt(dec - 8) : answer * 10n ** BigInt(8 - dec);
  if (price !== lastPrice && Number(updatedAt) >= Number(s[3])) {
    if (await send('poke', [id], `#${id} poke ${lastPrice} -> ${price}`)) actions++;
  }
}
log(`done, ${actions} tx`);
process.exit(0);
