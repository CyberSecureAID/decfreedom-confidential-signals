// End-to-end smoke test on BSC testnet with the real Zama relayer:
// register analyst, publish an encrypted signal, decrypt own levels, poke, seal, public-decrypt + finalize.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBsc, sepolia as zamaSepolia } from '@fhevm/sdk/chains';
import { defineFhevmChain } from '@fhevm/sdk/chains';

const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const feedAbi = JSON.parse(readFileSync('artifacts/contracts/mocks/MockPriceFeed.sol/MockPriceFeed.json', 'utf8')).abi;
const RPC = process.env.BSC_TESTNET_RPC_URL;
const RELAYER = process.env.RELAYER_URL ?? zamaBsc.fhevm.relayerUrl;
const account = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const publicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
const wallet = createWalletClient({ chain: bscTestnet, transport: http(RPC), account });
const C = { address: dep.ConfidentialSignals, abi };
const PAIR = keccak256(toHex('DEMO/USD'));
const P = (x) => BigInt(Math.round(x * 1e8));
const step = (m) => console.log(new Date().toISOString().slice(11, 19), m);
const send = async (fn, args, label, address = C.address, a = abi) => {
  const hash = await wallet.writeContract({ address, abi: a, functionName: fn, args });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  step(`${label}: ${r.status} gas=${r.gasUsed} ${hash}`);
  if (r.status !== 'success') throw new Error(label + ' reverted');
  return r;
};

if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
await initFhevmRuntime();
const chain = defineFhevmChain({ ...zamaBsc, fhevm: { ...zamaBsc.fhevm, relayerUrl: RELAYER } });
const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
// Key material (FHE public key + CRS) is verified against KMSGeneration on Ethereum Sepolia.
const fhe = createFhevmClient({ publicClient, chain, options: { keyVerification: { chain: zamaSepolia, client: sepoliaClient } } });
await fhe.ready;
step('fhevm client ready (relayer ' + RELAYER.slice(0, 40) + '…)');

const me = await publicClient.readContract({ ...C, functionName: 'analysts', args: [account.address] });
if (!me[0]) await send('registerAnalyst', ['Helios (smoke)', parseUnits('10', 6)], 'registerAnalyst');

await send('setAnswer', [P(100)], 'feed=100', dep.DemoFeed, feedAbi);
const enc = await fhe.encryptValues({
  values: [{ type: 'euint64', value: P(100) }, { type: 'euint64', value: P(95) }, { type: 'euint64', value: P(110) }],
  contractAddress: C.address, userAddress: account.address,
});
step('encrypted 3 inputs, proof bytes=' + (enc.inputProof.length - 2) / 2);
const r = await send('publishSignal', [PAIR, true, 600, enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof], 'publishSignal');
const id = (await publicClient.readContract({ ...C, functionName: 'signalCount' })) - 1n;
step('signal id ' + id);

const h = await publicClient.readContract({ ...C, functionName: 'getSignalHandles', args: [id] });
const tkp = await fhe.generateTransportKeyPair();
const permit = await fhe.signLegacyDecryptionPermit({
  contractAddresses: [C.address], startTimestamp: Math.floor(Date.now() / 1000) - 60, durationSeconds: 86400,
  signerAddress: account.address, signer: { signTypedData: (d) => account.signTypedData(d) }, transportKeyPair: tkp,
});
const clear = await fhe.decryptValues({ encryptedValues: [h[0], h[1], h[2], h[3]], contractAddress: C.address, transportKeyPair: tkp, signedPermit: permit });
step('analyst user-decrypt: ' + clear.map((v) => String(v.value)).join(' / '));

await send('setAnswer', [P(99)], 'feed=99 (touch entry)', dep.DemoFeed, feedAbi);
await send('poke', [id], 'poke');
await send('setAnswer', [P(111)], 'feed=111 (target)', dep.DemoFeed, feedAbi);
await send('poke', [id], 'poke');
await send('seal', [id], 'seal (analyst closes early)');
const s = await publicClient.readContract({ ...C, functionName: 'getSignal', args: [id] });
step('outcome handle ' + s[8]);
const pub = await fhe.decryptPublicValuesWithSignatures({ encryptedValues: [s[8]] });
step('KMS public decrypt: ' + String(pub.clearValues[0].value) + ' (1=Win)');
await send('finalize', [id, [...pub.checkSignaturesArgs.handlesList], pub.checkSignaturesArgs.abiEncodedCleartexts, pub.checkSignaturesArgs.decryptionProof], 'finalize');
const s2 = await publicClient.readContract({ ...C, functionName: 'getSignal', args: [id] });
const a2 = await publicClient.readContract({ ...C, functionName: 'analysts', args: [account.address] });
step(`final: status=${s2[6]} result=${s2[7]} wins=${a2[4]} losses=${a2[5]}`);
process.exit(0);
