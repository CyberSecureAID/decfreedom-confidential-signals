// Verifies every deployed contract on BscScan (Etherscan API v2) using `hardhat verify`.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const NET = process.argv[2] ?? 'bscTestnet';
const dep = JSON.parse(readFileSync(`deployments.${NET}.json`, 'utf8'));
const P = (x) => String(BigInt(Math.round(x * 1e8)));
const jobs = [
  [dep.ConfidentialSignals, [dep.PaymentToken, dep.deployer]],
  [dep.PaymentToken, []],
  [dep.DemoFeed, ['8', 'DEMO/USD', P(100)]],
  ...Object.entries(dep.marketFeeds ?? {}).map(([pair, addr]) => [addr, ['8', pair, P({ 'BNB/USDT': 466, 'BTC/USDT': 49800, 'ETH/USDT': 2950, 'SOL/USDT': 140 }[pair])]]),
];
let failed = 0;
for (const [addr, args] of jobs) {
  console.log(`\n== ${addr} ${JSON.stringify(args)}`);
  const r = spawnSync('npx', ['hardhat', 'verify', '--network', NET, addr, ...args], { encoding: 'utf8', env: process.env });
  process.stdout.write(r.stdout ?? ''); process.stderr.write(r.stderr ?? '');
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  if (r.status !== 0 && !/already been verified|verified successfully/i.test(out)) failed++;
}
process.exit(failed ? 1 : 0);
