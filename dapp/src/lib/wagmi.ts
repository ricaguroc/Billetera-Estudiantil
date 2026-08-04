import { createConfig, http, injected } from "wagmi";
import { hardhat } from "wagmi/chains";

/**
 * wagmi configuration for CriptoClase.
 *
 * Only the local Hardhat chain (id 31337) is declared: CCL is meant for a private
 * network and must never be reachable on a public one. Adding mainnet here would be
 * a domain error, not just a config choice.
 *
 * `injected()` is the connector for any wallet that injects itself into the browser
 * as `window.ethereum` — MetaMask being the one we target.
 */
export const wagmiConfig = createConfig({
  chains: [hardhat],
  connectors: [injected()],
  transports: {
    [hardhat.id]: http(),
  },
});

// Registers the config type globally so every wagmi hook infers the configured
// chains instead of falling back to a generic, unchecked type.
declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
