"use client";

import { useBlock } from "wagmi";

import { BLOCK_POLL_MS } from "./polling";

/**
 * Timestamp of the latest block, polled every 2 s (the block time on Besu).
 *
 * This is the only clock that decisions may use (see `time.ts`, D9). `timestamp` is
 * undefined until the first read lands, so callers must treat "unknown" as "do not act".
 */
export function useLatestBlock() {
  const { data, isLoading, error } = useBlock({
    query: { refetchInterval: BLOCK_POLL_MS },
  });

  return { timestamp: data?.timestamp, isLoading, error };
}
