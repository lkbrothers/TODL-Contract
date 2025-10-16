require("@nomicfoundation/hardhat-toolbox");
require("@typechain/hardhat");
require('dotenv').config();

require("@nomicfoundation/hardhat-verify");
require("@matterlabs/hardhat-zksync");
require("@matterlabs/hardhat-zksync-verify"); 

const ZKSOLC_VERSION = process.env.ZKSOLC_VERSION || "1.4.1"; 

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: false,
    },
  },
  zksolc: {
    version: ZKSOLC_VERSION,
    settings: {
      // find all available options in the official documentation
      // https://docs.zksync.io/build/tooling/hardhat/hardhat-zksync-solc#configuration
    },
  },
  typechain: {
    outDir: "types",        // 타입 생성 디렉토리
    target: "ethers-v6",    // 꼭 v6로 지정
  },
  mocha: {
    timeout: 40000
  },
  networks: {
    hardhat: {
      loggingEnabled: false
    },
    development: {
      url: process.env.PROVIDER_URL,
      accounts: [process.env.PRIVATE_KEY]
    },
    LKtestnet: {
      url: process.env.PROVIDER_URL,
      accounts: [process.env.PRIVATE_KEY]
    },
    StatusNetwork: {
      url: process.env.PROVIDER_URL,
      accounts: [process.env.PRIVATE_KEY],
      chainId: parseInt(process.env.VERIFY_CHAIN_ID, 10)
    },
    abstractTestnet: {
      url: process.env.PROVIDER_URL,
      ethNetwork: "sepolia",
      zksync: true,
      chainId: parseInt(process.env.VERIFY_CHAIN_ID, 10),
    },
  },
  etherscan: {
    apiKey: {
      // Is not required by blockscout. Can be any non-empty string
      'StatusNetwork': "abc",
      abstractTestnet: process.env.VERIFY_APIKEY
    },
    customChains: [
      {
        network: process.env.VERIFY_NETWORK,
        chainId: parseInt(process.env.VERIFY_CHAIN_ID, 10),
        urls: {
          apiURL: process.env.VERIFY_API_URL,
          browserURL: process.env.VERIFY_BROWSER_URL,
        }
      }
    ]
  },
};
