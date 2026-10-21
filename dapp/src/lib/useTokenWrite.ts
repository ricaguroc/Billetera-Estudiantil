"use client";

import { useCallback, useState } from "react";
import type { ContractFunctionName, Hex } from "viem";
import { hardhat } from "viem/chains";

import { useWalletClient } from "@/lib/session";
import { token } from "@/lib/token";

/** Every state-changing function on the token, so a typo in a call site fails to compile. */
export type TokenWriteFunction = ContractFunctionName<
  typeof token.abi,
  "nonpayable" | "payable"
>;

type WriteRequest = {
  functionName: TokenWriteFunction;
  args?: readonly unknown[];
};

/**
 * Sends a transaction signed by the locally derived key.
 *
 * This replaces wagmi's `useWriteContract`, which routes through a wallet connector. There
 * is no connector here and no extension to ask: the key is already in memory, so viem signs
 * and submits in one step.
 *
 * The three states of a write still have to be told apart — waiting to be submitted, being
 * mined, and final. This hook covers the first; pair `hash` with wagmi's
 * `useWaitForTransactionReceipt` for the other two.
 */
export function useTokenWrite() {
  const walletClient = useWalletClient();

  const [hash, setHash] = useState<Hex | undefined>(undefined);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** Which call is in flight, so a list can show a spinner on the right row. */
  const [pendingArgs, setPendingArgs] = useState<readonly unknown[] | undefined>(
    undefined,
  );

  const reset = useCallback(() => {
    setHash(undefined);
    setError(null);
    setPendingArgs(undefined);
  }, []);

  const write = useCallback(
    async ({ functionName, args = [] }: WriteRequest): Promise<Hex | undefined> => {
      if (!walletClient?.account) return;

      setIsPending(true);
      setError(null);
      setHash(undefined);
      setPendingArgs(args);

      try {
        const sent = await walletClient.writeContract({
          ...token,
          functionName,
          // Per-function argument types are lost crossing this generic boundary. The
          // function name above is still checked against the ABI, which catches the
          // mistake that actually happens: calling something that does not exist.
          args: args as never,
          account: walletClient.account,
          chain: hardhat,
          // The network charges nothing for gas, but viem still offers a 1 gwei tip by
          // default — and an account that has never held ether cannot cover an offer it
          // would never actually pay. Asking to pay zero is what lets a student transact
          // on their very first visit, with nobody having funded them.
          maxFeePerGas: 0n,
          maxPriorityFeePerGas: 0n,
        });
        setHash(sent);
        return sent;
      } catch (cause) {
        setError(cause as Error);
        setPendingArgs(undefined);
        return undefined;
      } finally {
        setIsPending(false);
      }
    },
    [walletClient],
  );

  return { write, reset, hash, isPending, error, pendingArgs };
}
