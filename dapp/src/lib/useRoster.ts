"use client";

import type { Address } from "viem";
import { useReadContract, useReadContracts } from "wagmi";

import { token } from "@/lib/token";

export type RosterEntry = { account: Address; name: string };

/**
 * The class roster, as the students registered it.
 *
 * On-chain storage cannot be iterated, so the contract exposes a count plus an indexed
 * getter and the list is assembled here. This chain has no Multicall3 deployed, so wagmi
 * falls back to one eth_call per student — fine for a classroom, not for a university.
 */
export function useRoster() {
  const { data: count } = useReadContract({
    ...token,
    functionName: "studentCount",
    query: { refetchInterval: 4000 },
  });

  const total = Number(count ?? 0n);

  const { data, isLoading } = useReadContracts({
    contracts: Array.from({ length: total }, (_, index) => ({
      ...token,
      functionName: "getStudent" as const,
      args: [BigInt(index)] as const,
    })),
    query: { enabled: total > 0, refetchInterval: 4000 },
  });

  const students = (data ?? []).flatMap((entry) =>
    entry.status === "success"
      ? // Dynamic contract arrays lose per-item inference, so the struct shape is
        // asserted here against the type mirrored from the contract.
        [entry.result as unknown as RosterEntry]
      : [],
  );

  return { students, total, isLoading };
}
