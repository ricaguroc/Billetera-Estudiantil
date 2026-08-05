"use client";

import { useReadContract, useReadContracts } from "wagmi";

import { type Reward, token } from "@/lib/token";

export type CatalogEntry = { id: bigint; reward: Reward | undefined };

/**
 * Reads the whole catalog.
 *
 * `rewardCount` is read first because the contract exposes no "give me every reward"
 * call — on-chain storage has no iteration, so the count plus indexed getters is the
 * standard shape. This chain has no Multicall3 deployed, so wagmi falls back to one
 * eth_call per reward; fine for a classroom catalog, not for thousands of items.
 */
export function useCatalog() {
  const { data: count } = useReadContract({
    ...token,
    functionName: "rewardCount",
    query: { refetchInterval: 4000 },
  });

  const total = Number(count ?? 0n);

  const { data, isLoading } = useReadContracts({
    contracts: Array.from({ length: total }, (_, id) => ({
      ...token,
      functionName: "getReward" as const,
      args: [BigInt(id)] as const,
    })),
    query: { enabled: total > 0, refetchInterval: 4000 },
  });

  const rewards: CatalogEntry[] = (data ?? []).map((entry, id) => ({
    id: BigInt(id),
    // Dynamic contract arrays lose per-item inference, so the struct shape is asserted
    // here against the type mirrored from the contract.
    reward: entry.status === "success" ? (entry.result as unknown as Reward) : undefined,
  }));

  return { rewards, total, isLoading };
}
