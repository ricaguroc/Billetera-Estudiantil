"use client";

import { useReadContract, useReadContracts } from "wagmi";

import { type Redemption, token } from "@/lib/token";

export type RedemptionEntry = { id: bigint; redemption: Redemption };

/**
 * The class ledger of redemptions, newest first.
 *
 * Nothing here is derived or cached off chain: the list is the contract's own
 * `_redemptions` array, read back through the count plus indexed getter. That is what
 * makes it a record rather than a log this app happens to keep — it survives the browser,
 * the server, and this codebase.
 *
 * One eth_call per redemption, like the roster and the catalog. A class that redeems
 * hundreds of times would want the `RewardRedeemed` event log instead.
 */
export function useRedemptions() {
  const { data: count } = useReadContract({
    ...token,
    functionName: "redemptionCount",
    query: { refetchInterval: 4000 },
  });

  const total = Number(count ?? 0n);

  const { data, isLoading } = useReadContracts({
    contracts: Array.from({ length: total }, (_, id) => ({
      ...token,
      functionName: "getRedemption" as const,
      args: [BigInt(id)] as const,
    })),
    query: { enabled: total > 0, refetchInterval: 4000 },
  });

  const redemptions: RedemptionEntry[] = (data ?? []).flatMap((entry, id) =>
    entry.status === "success"
      ? // Dynamic contract arrays lose per-item inference, so the struct shape is
        // asserted here against the type mirrored from the contract.
        [{ id: BigInt(id), redemption: entry.result as unknown as Redemption }]
      : [],
  );

  // Ids are assigned in order, so reversing puts the most recent redemption on top.
  redemptions.reverse();

  return { redemptions, total, isLoading };
}
