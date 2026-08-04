import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
      },
      production: {
        version: "0.8.28",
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
    // In-memory EVM used by the test suite. No node to start, no accounts to fund.
    hardhat: {
      type: "edr-simulated",
      chainType: "l1",
    },
    // Standalone JSON-RPC node started with `npm run node`. Unlike the in-memory EVM
    // above, this one outlives the process, so deployed state persists and MetaMask
    // can connect to it.
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
  },
});
