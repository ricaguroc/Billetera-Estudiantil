"use client";

import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { classToken } from "./contracts";
import { LIST_POLL_MS } from "./polling";

/** The class aggregate `stats()` struct (cap, minted, burned, supply, escrow, ...). */
export function useClassStats(cls: Address) {
  return useReadContract({
    ...classToken(cls),
    functionName: "stats",
    query: { refetchInterval: LIST_POLL_MS },
  });
}
