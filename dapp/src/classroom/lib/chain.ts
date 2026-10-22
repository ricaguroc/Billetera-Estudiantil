import { defineChain } from "viem";

/**
 * Chain configuration for the classroom console, driven by environment variables.
 *
 * Besu (chainId 482026) is the real target; Hardhat (31337) works by setting
 * `NEXT_PUBLIC_CHAIN_ID=31337`. Nothing here is hardcoded to a single network, which is
 * the point of living apart from the legacy `lib/wagmi.ts` (pinned to Hardhat).
 *
 * `NEXT_PUBLIC_WALLET_RPC_URL` is the URL MetaMask is told to use when the network is
 * added. It is NOT used for browser reads: those always go through the `/rpc` proxy.
 */
export const DEFAULT_CHAIN_ID = 482026;
export const DEFAULT_CHAIN_NAME = "CCL Besu";
export const DEFAULT_WALLET_RPC_URL = "http://127.0.0.1:8545";
export const NATIVE_SYMBOL = "ETH";

export type ChainConfig = {
  id: number;
  name: string;
  walletRpcUrl: string;
};

export type ChainEnv = {
  chainId?: string;
  chainName?: string;
  walletRpcUrl?: string;
};

/** Pure: turns raw env strings into a validated config, falling back to the defaults. */
export function resolveChainConfig(env: ChainEnv): ChainConfig {
  const parsedId = Number(env.chainId?.trim());
  const id =
    Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : DEFAULT_CHAIN_ID;

  return {
    id,
    name: env.chainName?.trim() || DEFAULT_CHAIN_NAME,
    walletRpcUrl: env.walletRpcUrl?.trim() || DEFAULT_WALLET_RPC_URL,
  };
}

/** Pure: the viem chain for a config. Its RPC is the one the wallet will be told about. */
export function buildChain(config: ChainConfig) {
  return defineChain({
    id: config.id,
    name: config.name,
    nativeCurrency: { name: "Ether", symbol: NATIVE_SYMBOL, decimals: 18 },
    rpcUrls: { default: { http: [config.walletRpcUrl] } },
  });
}

// Next only inlines `process.env.NEXT_PUBLIC_*` when each variable is read literally.
export const classroomChainConfig = resolveChainConfig({
  chainId: process.env.NEXT_PUBLIC_CHAIN_ID,
  chainName: process.env.NEXT_PUBLIC_CHAIN_NAME,
  walletRpcUrl: process.env.NEXT_PUBLIC_WALLET_RPC_URL,
});

export const classroomChain = buildChain(classroomChainConfig);
