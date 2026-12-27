import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem'; import { bscTestnet } from 'viem/chains';
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json','utf8'));
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json','utf8')).abi;
const pc = createPublicClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL) });
const C={address:dep.ConfidentialSignals,abi};
const n = await pc.readContract({...C,functionName:'signalCount'});
console.log('signals', n);
for (let i=0n;i<n;i++){ const s=await pc.readContract({...C,functionName:'getSignal',args:[i]}); console.log(i, 'status',s[6],'result',s[7],'lastPrice',s[5],'outcome',s[8]); }
const a = await pc.readContract({...C,functionName:'analysts',args:[dep.deployer]}); console.log('analyst',a);
