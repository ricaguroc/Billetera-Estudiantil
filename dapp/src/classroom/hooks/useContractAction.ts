"use client";

import type { Abi, Address } from "viem";

import { TX_REVERTED_MESSAGE, describeError } from "../lib/errors";
import { useContractWrite } from "./useContractWrite";
import { useTxDone } from "./useTxDone";

/**
 * One write plus its confirmation, ready for a form: `write` sends the transaction,
 * `isPending` covers the wallet prompt, `isConfirming` the mining, `isConfirmed` is true
 * only for a successful receipt and `errorMessage` is Spanish copy, already mapped.
 */
export function useContractAction<const TAbi extends Abi>(target: {
  address: Address;
  abi: TAbi;
}) {
  const { write, reset, hash, isPending, error } = useContractWrite(target);
  const { receipt, isConfirming, isConfirmed, isReverted, error: txError } =
    useTxDone(hash);

  const failure = error ?? txError;
  // A mined revert is not a viem error, so it carries its own message.
  const errorMessage = !failure
    ? undefined
    : !error && isReverted
      ? TX_REVERTED_MESSAGE
      : describeError(failure);

  return {
    write,
    reset,
    receipt,
    isPending,
    isConfirming,
    isConfirmed,
    isBusy: isPending || isConfirming,
    errorMessage,
  };
}
