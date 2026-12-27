// Publishes a confidential signal from the deployer/analyst key. Usage:
//   node scripts/publish.mjs "BNB/USD" long <entry> <stop> <target> <hours>
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBsc, sepolia as zamaSepolia, defineFhevmChain } from '@fhevm/sdk/chains';
const [pair, dir, e, st, tg, hours = '24'] = process.argv.slice(2);
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const account = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const pc = createPublicClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL) });
const wc = createWalletClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL), account });
if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
await initFhevmRuntime();
const chain = process.env.RELAYER_URL ? defineFhevmChain({ ...zamaBsc, fhevm: { ...zamaBsc.fhevm, relayerUrl: process.env.RELAYER_URL } }) : zamaBsc;
const sep = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
const fhe = createFhevmClient({ publicClient: pc, chain, options: { keyVerification: { chain: zamaSepolia, client: sep } } });
await fhe.ready;
const P = (x) => BigInt(Math.round(parseFloat(x) * 1e8));
const enc = await fhe.encryptValues({ values: [P(e), P(st), P(tg)].map((value) => ({ type: 'euint64', value })), contractAddress: dep.ConfidentialSignals, userAddress: account.address });
const hash = await wc.writeContract({ address: dep.ConfidentialSignals, abi, functionName: 'publishSignal', args: [keccak256(toHex(pair)), dir === 'long', Math.round(parseFloat(hours) * 3600), enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof] });
console.log((await pc.waitForTransactionReceipt({ hash })).status, hash);
process.exit(0);
