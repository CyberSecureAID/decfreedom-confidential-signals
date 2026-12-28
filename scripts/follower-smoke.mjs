// Follower end-to-end on BSC testnet with the real relayer: fresh wallet -> faucet -> setOperator -> subscribe ->
// decrypt paid flag -> viewSignal -> decrypt the three levels of an open signal of that analyst.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseEther, parseAbi } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBsc, sepolia as zamaSepolia, defineFhevmChain } from '@fhevm/sdk/chains';
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json', 'utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json', 'utf8')).abi;
const tokenAbi = parseAbi(['function faucet()', 'function setOperator(address, uint48)', 'function confidentialBalanceOf(address) view returns (bytes32)', 'function isOperator(address,address) view returns (bool)']);
const RPC = process.env.BSC_TESTNET_RPC_URL; const RELAYER = process.env.RELAYER_URL ?? zamaBsc.fhevm.relayerUrl;
const pc = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
const deployer = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const pk = process.env.FOLLOWER_PK ?? generatePrivateKey(); const follower = privateKeyToAccount(pk);
const wc = createWalletClient({ chain: bscTestnet, transport: http(RPC), account: follower });
const C = { address: dep.ConfidentialSignals, abi };
const step = (m) => console.log(new Date().toISOString().slice(11, 19), m);
const send = async (fn, args, label, address = C.address, a = abi) => { const hash = await wc.writeContract({ address, abi: a, functionName: fn, args }); const r = await pc.waitForTransactionReceipt({ hash }); step(`${label}: ${r.status} gas=${r.gasUsed} ${hash}`); if (r.status !== 'success') throw new Error(label); return r; };
step('follower ' + follower.address + (process.env.FOLLOWER_PK ? '' : ' (fresh, pk ' + pk + ')'));
if (Number(await pc.getBalance({ address: follower.address })) < 5e15) {
  const dw = createWalletClient({ chain: bscTestnet, transport: http(RPC), account: deployer });
  const h = await dw.sendTransaction({ to: follower.address, value: parseEther('0.01') }); await pc.waitForTransactionReceipt({ hash: h }); step('funded 0.01 tBNB');
}
if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
await initFhevmRuntime();
const chain = defineFhevmChain({ ...zamaBsc, fhevm: { ...zamaBsc.fhevm, relayerUrl: RELAYER } });
const sep = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
const fhe = createFhevmClient({ publicClient: pc, chain, options: { keyVerification: { chain: zamaSepolia, client: sep } } }); await fhe.ready; step('fhevm ready');
const ANALYST = process.env.ANALYST ?? '0x4b38ab60f87184bedcdeae098555e13674632b44';
const tkp = await fhe.generateTransportKeyPair();
const dec = async (handles, contract) => { const permit = await fhe.signLegacyDecryptionPermit({ transportKeyPair: tkp, contractAddresses: [contract], startTimestamp: Math.floor(Date.now() / 1000) - 60, durationSeconds: 86400, signerAddress: follower.address, signer: { signTypedData: (d) => follower.signTypedData(d) } }); const r = await fhe.decryptValues({ encryptedValues: handles, contractAddress: contract, transportKeyPair: tkp, signedPermit: permit }); return r.map((v) => v.value); };
if (!process.env.SKIP_FAUCET) await send('faucet', [], 'faucet', dep.PaymentToken, tokenAbi);
const bal = await pc.readContract({ address: dep.PaymentToken, abi: tokenAbi, functionName: 'confidentialBalanceOf', args: [follower.address] });
step('balance (decrypted) = ' + String((await dec([bal], dep.PaymentToken))[0]));
await send('setOperator', [C.address, Math.floor(Date.now() / 1000) + 3600], 'setOperator 1h', dep.PaymentToken, tokenAbi);
step('isOperator ' + (await pc.readContract({ address: dep.PaymentToken, abi: tokenAbi, functionName: 'isOperator', args: [follower.address, C.address] })));
await send('subscribe', [ANALYST], 'subscribe');
const [until, paidH] = await pc.readContract({ ...C, functionName: 'subscriptionOf', args: [follower.address, ANALYST] });
step('until ' + new Date(Number(until) * 1000).toISOString() + ' paid(decrypted) = ' + String((await dec([paidH], C.address))[0]));
const n = Number(await pc.readContract({ ...C, functionName: 'signalCount' }));
let id; for (let i = n - 1; i >= 0; i--) { const s = await pc.readContract({ ...C, functionName: 'getSignal', args: [BigInt(i)] }); if (s[0].toLowerCase() === ANALYST.toLowerCase()) { id = BigInt(i); break; } }
await send('viewSignal', [id], 'viewSignal #' + id);
const v = await pc.readContract({ ...C, functionName: 'viewOf', args: [id, follower.address] });
step('levels (decrypted) = ' + (await dec([v.entry, v.stop, v.target], C.address)).map((x) => Number(x) / 1e8).join(' / '));
process.exit(0);
