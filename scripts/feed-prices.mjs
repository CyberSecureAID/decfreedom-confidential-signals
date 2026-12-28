import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem'; import { bscTestnet } from 'viem/chains';
const dep = JSON.parse(readFileSync('deployments.bscTestnet.json','utf8'));
const pc = createPublicClient({ chain: bscTestnet, transport: http(process.env.BSC_TESTNET_RPC_URL) });
const ABI=[{type:'function',name:'latestRoundData',stateMutability:'view',inputs:[],outputs:[{type:'uint80'},{type:'int256'},{type:'uint256'},{type:'uint256'},{type:'uint80'}]}];
for (const [pair, addr] of Object.entries(dep.pairs)) { const [,a,,u] = await pc.readContract({address:addr,abi:ABI,functionName:'latestRoundData'}); console.log(pair, Number(a)/1e8, new Date(Number(u)*1000).toISOString().slice(11,19)); }
process.exit(0);
