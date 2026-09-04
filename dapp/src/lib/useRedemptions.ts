"use client";

import { useReadContract } from "wagmi";

import { type Redemption, token } from "@/lib/token";

export type RedemptionEntry = { id: bigint; redemption: Redemption };

/**
 * A class's redemption ledger, newest first, in one eth_call.
 *
 * `getRedemptions(classId)` replaced a count-plus-indexed-getter pair, so this no longer
 * routes through `useReadContracts` to fan out one call per redemption — and with it goes
 * the manual `as unknown as Redemption` cast that workaround needed, since a single
 * `useReadContract` call keeps full type inference.
 */
export function useRedemptions(classId: number | null | undefined) {
  const { data, isLoading, refetch } = useReadContract({
    ...token,
    functionName: "getRedemptions",
    args: classId !== null && classId !== undefined ? [BigInt(classId)] : undefined,
    query: { enabled: classId !== null && classId !== undefined, refetchInterval: 4000 },
  });

  const [ids, redemptions] = data ?? [[], []];

  const entries: RedemptionEntry[] = ids.map((id, index) => ({
    id,
    redemption: redemptions[index],
  }));

  // Ids are assigned in order, so reversing puts the most recent redemption on top.
  entries.reverse();

  return { redemptions: entries, total: entries.length, isLoading, refetch };
}
