import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import 'dotenv/config';
import { configVariable, defineConfig } from 'hardhat/config';


export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    profiles: {
      default: {
        version: '0.8.27',
        // Compilador local (solcjs) para entornos sin acceso a binaries.soliditylang.org.
        ...(process.env.SOLC_LOCAL ? { path: new URL('./node_modules/solc/soljson.js', import.meta.url).pathname } : {}),
      },
      production: {
        version: '0.8.27',
        ...(process.env.SOLC_LOCAL ? { path: new URL('./node_modules/solc/soljson.js', import.meta.url).pathname } : {}),
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: 'edr-simulated',
      chainType: 'l1',
    },
    localhost: {
      type: 'http',
      chainType: 'l1',
      chainId: 31337,
      url: 'http://127.0.0.1:8545',
    },
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    bsc: {
      type: 'http',
      chainType: 'l1',
      chainId: 56,
      url: process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com',
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
    sepolia: {
      type: 'http',
      chainType: 'l1',
      chainId: 11155111,
      url: configVariable('SEPOLIA_RPC_URL'),
      accounts: [configVariable('SEPOLIA_PRIVATE_KEY')],
    },
  },
  verify: {
    etherscan: {
      apiKey: process.env.ETHERSCAN_API_KEY || configVariable('ETHERSCAN_API_KEY'),
    },
  },
  chainDescriptors: {
    56: {
      name: 'BNB Smart Chain',
      blockExplorers: { etherscan: { name: 'BscScan', url: 'https://bscscan.com', apiUrl: 'https://api.etherscan.io/v2/api' } },
    },
    97: {
      name: 'BSC Testnet',
      blockExplorers: { etherscan: { name: 'BscScan', url: 'https://testnet.bscscan.com', apiUrl: 'https://api.etherscan.io/v2/api' } },
    },
  },
});
