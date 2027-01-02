// Deploys keeper-updated market feeds (MockPriceFeed, Chainlink-compatible) for spot pairs and
// registers them on ConfidentialSignals. Testnet only: Chainlink testnet feeds are not market-representative,
// so the keeper mirrors Binance spot into these feeds every 10 minutes. Mainnet uses Chainlink directly.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
const PAIRS = { 'BNB/USDT': 466, 'BTC/USDT': 49800, 'ETH/USDT': 2950, 'SOL/USDT': 140, 'DOT/USDT': 4, 'LINK/USDT': 7.5 }; // placeholders; keeper overwrites within 10 min. DOT/LINK: monedas de los analistas Atlas/Orion
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const feedArt = JSON.parse(readFileSync('artifacts/contracts/mocks/MockPriceFeed.sol/MockPriceFeed.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const rpc = http(process.env.BSC_TESTNET_RPC_URL);
const pc = createPublicClient({ chain: bscTestnet, transport: rpc });
const keeper = createWalletClient({ chain: bscTestnet, transport: rpc, account: privateKeyToAccount(process.env.KEEPER_PRIVATE_KEY) });
const owner = createWalletClient({ chain: bscTestnet, transport: rpc, account: privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY) });
dep.marketFeeds ??= {};
for (const [pair, p0] of Object.entries(PAIRS)) {
  if (dep.marketFeeds[pair]) continue;
  const hash = await keeper.deployContract({ abi: feedArt.abi, bytecode: feedArt.bytecode, args: [8, pair, BigInt(Math.round(p0 * 1e8))] });
  const r = await pc.waitForTransactionReceipt({ hash });
  const h2 = await owner.writeContract({ address: dep.ConfidentialSignals, abi, functionName: 'setFeed', args: [keccak256(toHex(pair)), r.contractAddress] });
  await pc.waitForTransactionReceipt({ hash: h2 });
  dep.marketFeeds[pair] = r.contractAddress; dep.pairs[pair] = r.contractAddress;
  console.log(pair, r.contractAddress);
}
writeFileSync('deployments.bscTestnet.json', JSON.stringify(dep, null, 2));
process.exit(0);
