/**
 * Deploys the demo stack to the selected network:
 *   1. ConfidentialUSDTest (ERC-7984 token with faucet)   [skipped if PAYMENT_TOKEN is set]
 *   2. MockPriceFeed for the DEMO/USD pair (owner-settable price, used in the demo video)
 *   3. ConfidentialSignals(paymentToken, deployer) + feeds, then ownership transfer to OWNER_ADDRESS
 *
 * Usage: SOLC_LOCAL=1 npx hardhat run scripts/deploy.ts --network bscTestnet
 */
import { network } from 'hardhat';
import { keccak256, toHex, type Address } from 'viem';
import { writeFileSync } from 'node:fs';

const DEMO_PAIR = 'DEMO/USD';
// Chainlink feeds on BSC testnet (set CHAINLINK_FEEDS="SOL/USD=0x...,BNB/USD=0x..." to register real ones)
const chainlinkFeeds = (process.env.CHAINLINK_FEEDS ?? '')
  .split(',')
  .filter(Boolean)
  .map((kv) => kv.split('=') as [string, Address]);

const { viem, networkName } = await network.connect();
const [deployer] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
console.log(`network=${networkName} deployer=${deployer.account.address}`);

let paymentToken = process.env.PAYMENT_TOKEN as Address | undefined;
if (!paymentToken) {
  const token = await viem.deployContract('ConfidentialUSDTest');
  paymentToken = token.address;
  console.log(`ConfidentialUSDTest: ${paymentToken}`);
}

let demoFeed = process.env.DEMO_FEED as Address | undefined;
if (!demoFeed) {
  const feed = await viem.deployContract('MockPriceFeed', [8, DEMO_PAIR, 100_00000000n]);
  demoFeed = feed.address;
  console.log(`MockPriceFeed (${DEMO_PAIR}): ${demoFeed}`);
}

const signals = await viem.deployContract('ConfidentialSignals', [paymentToken, deployer.account.address]);
console.log(`ConfidentialSignals: ${signals.address}`);

const pairs: Record<string, Address> = { [DEMO_PAIR]: demoFeed };
for (const [pair, addr] of chainlinkFeeds) pairs[pair] = addr;
for (const [pair, addr] of Object.entries(pairs)) {
  const hash = await signals.write.setFeed([keccak256(toHex(pair)), addr]);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`feed ${pair} -> ${addr}`);
}

if (process.env.PAUSE_PUBLISHING === '1') {
  const hash = await signals.write.setPublishingPaused([true]);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log('publishing paused');
}

const owner = process.env.OWNER_ADDRESS as Address | undefined;
if (owner && owner.toLowerCase() !== deployer.account.address.toLowerCase()) {
  const hash = await signals.write.transferOwnership([owner]);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`ownership offered to ${owner} (must call acceptOwnership)`);
}

const out = {
  network: networkName,
  chainId: await publicClient.getChainId(),
  deployer: deployer.account.address,
  ConfidentialSignals: signals.address,
  PaymentToken: paymentToken,
  DemoFeed: demoFeed,
  pairs,
  deployedAt: new Date().toISOString(),
};
writeFileSync(`deployments.${networkName}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
