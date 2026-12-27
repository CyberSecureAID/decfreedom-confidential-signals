// Cloudflare Worker: reverse proxy to public testnet endpoints (used only from the dev sandbox,
// whose network is allow-listed). Routes: /<KEY>/rpc, /<KEY>/relayer/..., /<KEY>/scan/..., /<KEY>/sepolia
// and a helper page /fondear that lets a MetaMask user add BSC testnet and fund the deployer.
const TARGETS = {
  rpc: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  rpc2: 'https://bsc-testnet-rpc.publicnode.com',
  relayer: 'https://relayer.testnet.zama.org',
  scan: 'https://api-testnet.bscscan.com',
  sepolia: 'https://ethereum-sepolia-rpc.publicnode.com',
  sepolia2: 'https://rpc.sepolia.org',
  s3: 'https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com',
  binance: 'https://data-api.binance.vision',
  etherscan: 'https://api.etherscan.io',
};
const PAGE = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fondear deployer (BSC testnet)</title>
<style>body{font-family:system-ui;background:#05070a;color:#f3f5f7;max-width:560px;margin:40px auto;padding:0 18px;line-height:1.5}button{font:inherit;font-weight:700;background:#E8B84B;color:#141004;border:0;border-radius:10px;padding:14px 18px;width:100%;margin:10px 0;cursor:pointer}code{background:#1a1f27;padding:2px 6px;border-radius:6px;word-break:break-all}#log{font-family:monospace;font-size:13px;color:#c4cad3;white-space:pre-wrap;margin-top:14px}</style>
<h2>Fondear el deployer en BSC Testnet</h2>
<p>Esta página solo pide a tu MetaMask dos cosas: agregar la red de prueba y enviar <b>0.15 tBNB</b> (dinero de prueba, sin valor) al deployer <code>0x4B38AB60F87184beDCdEaE098555E13674632B44</code>.</p>
<button id="b1">1. Agregar / cambiar a BSC Testnet</button>
<button id="b2">2. Enviar 0.15 tBNB al deployer</button>
<div id="log"></div>
<script>
const log=(m)=>{document.getElementById('log').textContent+=m+"\\n"};
const CHAIN={chainId:'0x61',chainName:'BNB Smart Chain Testnet',nativeCurrency:{name:'tBNB',symbol:'tBNB',decimals:18},rpcUrls:['https://data-seed-prebsc-1-s1.bnbchain.org:8545'],blockExplorerUrls:['https://testnet.bscscan.com']};
async function eth(){ if(!window.ethereum){log('No se detecta MetaMask.');throw 0;} return window.ethereum; }
document.getElementById('b1').onclick=async()=>{try{const e=await eth();await e.request({method:'eth_requestAccounts'});try{await e.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x61'}]});}catch(x){await e.request({method:'wallet_addEthereumChain',params:[CHAIN]});}log('Red BSC Testnet lista.');}catch(x){log('Error: '+(x.message||x));}};
document.getElementById('b2').onclick=async()=>{try{const e=await eth();const [from]=await e.request({method:'eth_requestAccounts'});const id=await e.request({method:'eth_chainId'});if(id!=='0x61'){log('Primero pulsa el botón 1.');return;}const hash=await e.request({method:'eth_sendTransaction',params:[{from,to:'0x4B38AB60F87184beDCdEaE098555E13674632B44',value:'0x214E8348C4F0000'}]});log('Enviado. Hash: '+hash);}catch(x){log('Error: '+(x.message||x));}};
</script></html>`;
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/fondear') return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const [, key, name, ...rest] = url.pathname.split('/');
    if (key !== env.KEY) return new Response('not found', { status: 404 });
    const base = TARGETS[name];
    if (!base) return new Response('unknown target', { status: 404 });
    const target = new URL(base);
    if (rest.length) target.pathname = target.pathname.replace(/\/$/, '') + '/' + rest.join('/');
    target.search = url.search;
    const headers = new Headers(request.headers);
    headers.delete('host'); headers.delete('cf-connecting-ip');
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    const res = await fetch(target.toString(), { method: request.method, headers, body, redirect: 'follow' });
    const out = new Headers(res.headers);
    out.set('access-control-allow-origin', '*');
    // The relayer hands out key URLs on S3; rewrite them so the sandbox can fetch them through this proxy too.
    if (name === 'relayer' && (res.headers.get('content-type') || '').includes('json')) {
      const txt = (await res.text()).split(TARGETS.s3).join(`${url.origin}/${key}/s3`);
      out.delete('content-length'); out.delete('content-encoding');
      return new Response(txt, { status: res.status, headers: out });
    }
    return new Response(res.body, { status: res.status, headers: out });
  },
};
