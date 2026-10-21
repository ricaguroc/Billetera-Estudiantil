import { createConfig, http } from "wagmi";
import { hardhat } from "wagmi/chains";

import { rpcUrl } from "@/lib/rpcUrl";

/**
 * wagmi configuration for CriptoClase.
 *
 * Only the local Hardhat chain (id 31337) is declared: CCL is meant for a private
 * network and must never be reachable on a public one. Adding mainnet here would be
 * a domain error, not just a config choice.
 *
 * There are no connectors. This app does not talk to a wallet extension — it derives the
 * user's key itself (`identity.ts`) and signs with it directly (`useTokenWrite.ts`). wagmi
 * is kept purely for reads, which need a transport and no account at all.
 */
export const wagmiConfig = createConfig({
  chains: [hardhat],
  transports: {
    [hardhat.id]: http(rpcUrl()),
  },
});

// Registers the config type globally so every wagmi hook infers the configured
// chains instead of falling back to a generic, unchecked type.
declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
