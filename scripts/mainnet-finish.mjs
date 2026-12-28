import { createPublicClient, createWalletClient, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { readFileSync } from 'node:fs';
const abi = JSON.parse(readFileSync('artifacts/contracts/ConfidentialSignals.sol/ConfidentialSignals.json','utf8')).abi;
const account = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const pc = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') });
const wc = createWalletClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com'), account });
const S = '0xf27ddc3676421ddc776212a9b2182bd2c511a2d9';
const feeds = { 'BTC/USD': '0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf', 'ETH/USD': '0x9ef1B8c0E4F7dc8bF5719Ea496883DC6401d5b2e' };
const send = async (functionName, args) => {
  for (let i = 0; i < 4; i++) {
    try {
      const nonce = await pc.getTransactionCount({ address: account.address, blockTag: 'pending' });
      const hash = await wc.writeContract({ address: S, abi, functionName, args, nonce });
      let r; for (let k = 0; k < 20; k++) { try { r = await pc.getTransactionReceipt({ hash }); if (r) break; } catch {} await new Promise(x => setTimeout(x, 3000)); }
      console.log(functionName, JSON.stringify(args), r.status, hash); return;
    } catch (e) { if (!/nonce/i.test(String(e.message))) throw e; await new Promise(r => setTimeout(r, 4000)); }
  }
  throw new Error('nonce retries exhausted: ' + functionName);
};
for (const [p, a] of Object.entries(feeds)) {
  const cur = await pc.readContract({ address: S, abi, functionName: 'feeds', args: [keccak256(toHex(p))] });
  if (cur.toLowerCase() === a.toLowerCase()) { console.log('feed ok', p); continue; }
  await send('setFeed', [keccak256(toHex(p)), a]);
}
if (!(await pc.readContract({ address: S, abi, functionName: 'publishingPaused' }))) await send('setPublishingPaused', [true]);
const owner = await pc.readContract({ address: S, abi, functionName: 'owner' });
const pend = await pc.readContract({ address: S, abi, functionName: 'pendingOwner' });
if (pend.toLowerCase() !== '0x3e8186af31b266bc29080f75a0e602cbd481a294') await send('transferOwnership', ['0x3E8186Af31B266bc29080f75A0e602cBD481A294']);
console.log('owner', owner, 'pending', await pc.readContract({ address: S, abi, functionName: 'pendingOwner' }), 'paused', await pc.readContract({ address: S, abi, functionName: 'publishingPaused' }));
console.log('balance', Number(await pc.getBalance({ address: account.address })) / 1e18);
