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
writeFileSync('deployments.bscTestnet.json', JSON.stringify(dep, null, 2));
process.exit(0);
