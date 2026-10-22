"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Hex } from "viem";
import { useWaitForTransactionReceipt } from "wagmi";

import { TX_REVERTED_MESSAGE } from "../lib/errors";
import { txOutcome } from "../lib/txOutcome";

/**
 * Waits for the receipt of `hash`, then invalidates every cached read once (success or
 * revert) so lists refresh right away instead of waiting for the next poll.
 *
 * `isConfirmed` is true ONLY for a successful receipt. A reverted one sets `isReverted`
 * and surfaces `error` with a Spanish message the UI can show as is.
 */
export function useTxDone(hash: Hex | undefined) {
  const queryClient = useQueryClient();
  const { data: receipt, isLoading: isConfirming, error: receiptError } =
    useWaitForTransactionReceipt({ hash });

  const outcome = txOutcome(receipt);

  useEffect(() => {
    if (receipt) void queryClient.invalidateQueries();
  }, [receipt, queryClient]);

  const error =
    outcome === "reverted" ? new Error(TX_REVERTED_MESSAGE) : receiptError;

  return {
    receipt,
    isConfirming,
    isConfirmed: outcome === "success",
    isReverted: outcome === "reverted",
    error,
  };
}
