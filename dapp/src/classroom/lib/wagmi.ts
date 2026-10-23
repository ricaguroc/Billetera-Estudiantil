import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";

import { MAX_BATCH_SIZE } from "@/lib/rpcAllowlist";
import { rpcUrl } from "@/lib/rpcUrl";

import { classroomChain } from "./chain";

/**
 * wagmi configuration for the `/classroom` route only.
 *
 * Wallet: the `injected` connector (MetaMask). There is no password, session or key
 * derivation: the connected account is the identity.
 * Reads: through the `/rpc` proxy, batched up to the proxy's `MAX_BATCH_SIZE`.
 * Writes: MetaMask signs and sends them to the RPC it was configured with.
 *
 * It is also registered as wagmi's global config type (see the `Register` declaration
 * below), so every hook infers the configured chain instead of a generic one.
 */
export const classroomWagmiConfig = createConfig({
  chains: [classroomChain],
  connectors: [injected()],
  ssr: true,
  transports: {
    [classroomChain.id]: http(rpcUrl(), { batch: { batchSize: MAX_BATCH_SIZE } }),
  },
});

declare module "wagmi" {
  interface Register {
    config: typeof classroomWagmiConfig;
  }
}
