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
 * It deliberately does not redeclare wagmi's global `Register`; the legacy config still
 * owns that until the legacy files are removed.
 */
export const classroomWagmiConfig = createConfig({
  chains: [classroomChain],
  connectors: [injected()],
  ssr: true,
  transports: {
    [classroomChain.id]: http(rpcUrl(), { batch: { batchSize: MAX_BATCH_SIZE } }),
  },
});
