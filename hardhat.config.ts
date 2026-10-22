import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
        // The multi-teacher model pushed the bytecode past the 24576-byte deploy limit.
        // The optimizer brings it comfortably back under, and the private network this is
        // headed for wants optimized bytecode anyway, so it now matches the production profile.
        settings: {
          // Matches the Besu genesis (cancunTime 0), so the bytecode never targets a newer fork.
          evmVersion: "cancun",
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
      production: {
        version: "0.8.28",
        settings: {
          // Matches the Besu genesis (cancunTime 0), so the bytecode never targets a newer fork.
          evmVersion: "cancun",
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    // In-memory EVM used by the test suite, and the node started by `npm run node`.
    //
    // Gas costs nothing here. Students and teachers derive their own accounts in the
    // browser, so those accounts start empty and there is nobody to fund them — a nonzero
    // gas price would mean nobody could do anything on their first visit. Metering still
    // happens (it is what guarantees a transaction terminates); only the price is zero,
    // which is exactly how the private network this is headed for will be configured.
    hardhat: {
      type: "edr-simulated",
      chainType: "l1",
      initialBaseFeePerGas: 0,
    },
    // Standalone JSON-RPC node started with `npm run node`. Unlike the in-memory EVM
    // above, this one outlives the process, so deployed state persists and MetaMask
    // can connect to it.
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    // Persistent single-validator QBFT node started with `npm run node:besu` (see besu/).
    // The deployer key is generated locally into besu/.keys/.env and never committed;
    // `npm run deploy:besu` loads that file, and other shells can export the variable.
    besu: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
      chainId: 482026,
      accounts: [configVariable("BESU_DEPLOYER_KEY")],
      gasPrice: 0,
    },
  },
});
