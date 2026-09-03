"use client";

import { useReadContract } from "wagmi";

import { type Reward, token } from "@/lib/token";

export type CatalogEntry = { id: bigint; reward: Reward };

/**
 * A class's reward catalog, active and inactive items alike, in one eth_call.
 *
 * `getRewards(classId)` replaced a count-plus-indexed-getter pair, so this no longer routes
 * through `useReadContracts` to fan out one call per reward — and with it goes the manual
 * `as unknown as Reward` cast that workaround needed, since a single `useReadContract` call
 * keeps full type inference.
 */
export function useCatalog(classId: number | null | undefined) {
  const { data, isLoading } = useReadContract({
    ...token,
    functionName: "getRewards",
    args: classId !== null && classId !== undefined ? [BigInt(classId)] : undefined,
    query: { enabled: classId !== null && classId !== undefined, refetchInterval: 4000 },
  });

  const [ids, rewards] = data ?? [[], []];

  const entries: CatalogEntry[] = ids.map((id, index) => ({
    id,
    reward: rewards[index],
  }));

  return { rewards: entries, total: entries.length, isLoading };
}
