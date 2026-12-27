// Thin wrapper around @fhevm/sdk (viem flavour) for the browser.
// - encrypt(): builds the encrypted inputs + proof for publishSignal
// - userDecrypt(): decrypts handles the contract allowed for the connected wallet (EIP-712 permit, signed once per session)
// - publicDecrypt(): fetches a publicly decryptable handle with the KMS proof, ready for finalize()
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet, sepolia as zamaSepolia } from '@fhevm/sdk/chains';
import { createPublicClient, http, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { sepolia } from 'viem/chains';

// The FHE public key and CRS are verified against Zama's KMSGeneration contract on Ethereum Sepolia.
const SEPOLIA_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';

type Client = ReturnType<typeof createFhevmClient>;

let client: Client | undefined;
let ready: Promise<Client> | undefined;

export function fhevmReady(publicClient: PublicClient): Promise<Client> {
  if (ready) return ready;
  ready = (async () => {
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
    await initFhevmRuntime();
    const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(SEPOLIA_RPC) });
    const c = createFhevmClient({ publicClient, chain: bscTestnet, options: { keyVerification: { chain: zamaSepolia, client: sepoliaClient } } });
    await c.ready;
    client = c;
    return c;
  })();
  return ready;
}

export async function encryptUint64s(
  publicClient: PublicClient,
  contractAddress: Address,
  userAddress: Address,
  values: bigint[],
): Promise<{ handles: Hex[]; inputProof: Hex }> {
  const c = await fhevmReady(publicClient);
  const res = await c.encryptValues({
    values: values.map((value) => ({ type: 'euint64', value })),
    contractAddress,
    userAddress,
  });
  return { handles: res.encryptedValues as unknown as Hex[], inputProof: res.inputProof as Hex };
}

// One permit per (wallet, contract) per page load.
const permits = new Map<string, { transportKeyPair: unknown; signedPermit: unknown }>();

async function permitFor(c: Client, wallet: WalletClient, user: Address, contractAddress: Address) {
  const key = `${user.toLowerCase()}:${contractAddress.toLowerCase()}`;
  const cached = permits.get(key);
  if (cached) return cached;
  const transportKeyPair = await c.generateTransportKeyPair();
  const signedPermit = await c.signLegacyDecryptionPermit({
    contractAddresses: [contractAddress],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 7 * 24 * 3600,
    signerAddress: user,
    signer: { signTypedData: (data: Parameters<WalletClient['signTypedData']>[0]) => wallet.signTypedData({ ...data, account: user }) },
    transportKeyPair,
  });
  const entry = { transportKeyPair, signedPermit };
  permits.set(key, entry);
  return entry;
}

export async function userDecrypt(
  publicClient: PublicClient,
  wallet: WalletClient,
  user: Address,
  contractAddress: Address,
  handles: Hex[],
): Promise<(bigint | boolean)[]> {
  const c = await fhevmReady(publicClient);
  const { transportKeyPair, signedPermit } = await permitFor(c, wallet, user, contractAddress);
  const values = await c.decryptValues({
    encryptedValues: handles,
    contractAddress,
    transportKeyPair: transportKeyPair as never,
    signedPermit: signedPermit as never,
  });
  return values.map((v) => (typeof v.value === 'number' ? BigInt(v.value) : (v.value as bigint | boolean)));
}

export async function publicDecryptWithProof(
  publicClient: PublicClient,
  handle: Hex,
): Promise<{ clear: bigint; handlesList: Hex[]; abiEncodedCleartexts: Hex; decryptionProof: Hex }> {
  const c = await fhevmReady(publicClient);
  const res = await c.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
  const v = res.clearValues[0]?.value;
  return {
    clear: typeof v === 'bigint' ? v : BigInt(v as number),
    handlesList: [...res.checkSignaturesArgs.handlesList] as Hex[],
    abiEncodedCleartexts: res.checkSignaturesArgs.abiEncodedCleartexts as Hex,
    decryptionProof: res.checkSignaturesArgs.decryptionProof as Hex,
  };
}

export function fhevmClient() {
  return client;
}
