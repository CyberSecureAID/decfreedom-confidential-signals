// Registers Chainlink aggregators (BSC testnet) as price feeds. Owner-only.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
const FEEDS = {
  'BNB/USD': '0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526',
  'BTC/USD': '0x5741306c21795FdCBb9b265Ea0255F499DFe515C',
  'ETH/USD': '0x143db3CEEfbdfe5631aDD3E50f7614B6ba708BA7',
  // keeper-mirrored spot feeds (see scripts/market-feeds.mjs)
  'BNB/USDT': '0x9233bf3e7345912b6465e5065fdb36b865b35e91',
  'BTC/USDT': '0xb73c5a988c4f472b9f071f5b75272f406a48bacb',
  'ETH/USDT': '0x8c5951d88c637239de94ba2149b83182277f8ab8',
  'SOL/USDT': '0x8c182590a8884e9349bd6a255bb60e4775145588',
};
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const account = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const pc = createPublicClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL) });
const wc = createWalletClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL), account });
for (const [pair, addr] of Object.entries(FEEDS)) {
  const hash = await wc.writeContract({ address: dep.ConfidentialSignals, abi, functionName: 'setFeed', args: [keccak256(toHex(pair)), addr] });
  const r = await pc.waitForTransactionReceipt({ hash });
  console.log(pair, addr, r.status);
  dep.pairs[pair] = addr;
}
dep.marketFeeds = { 'BNB/USDT': FEEDS['BNB/USDT'], 'BTC/USDT': FEEDS['BTC/USDT'], 'ETH/USDT': FEEDS['ETH/USDT'], 'SOL/USDT': FEEDS['SOL/USDT'] };
dep.previous = [{ ConfidentialSignals: '0xf27ddc3676421ddc776212a9b2182bd2c511a2d9', retired: '2026-12-27T22:48:00Z', reason: 'v1; replaced after self-audit (per-signal oracle snapshot, renewal flag, name bounds)' }];
writeFileSync('deployments.bscTestnet.json', JSON.stringify(dep, null, 2));
process.exit(0);
