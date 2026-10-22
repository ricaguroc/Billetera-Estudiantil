"use client";

import { useCallback, useState } from "react";
import type { Abi, Address, ContractFunctionName, Hex } from "viem";
import { useWriteContract } from "wagmi";

import { registeredChainId } from "../lib/ClassroomWagmiProvider";

type WriteRequest<TAbi extends Abi> = {
  functionName: ContractFunctionName<TAbi, "nonpayable" | "payable">;
  args?: readonly unknown[];
};

/**
 * Sends a transaction through the connected wallet (MetaMask).
 *
 * Same `{ write, reset, hash, isPending, error, pendingArgs }` shape as the legacy
 * `useTokenWrite`, but over `writeContractAsync`: the wallet signs and sends to its own
 * RPC, and the user approves each call. No fee overrides.
 *
 * `isPending` covers "waiting for the wallet and submission". Pair `hash` with
 * `useTxDone` for the mining and final states.
 */
export function useContractWrite<const TAbi extends Abi>(target: {
  address: Address;
  abi: TAbi;
}) {
  const { writeContractAsync } = useWriteContract();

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

  const { address, abi } = target;

  const write = useCallback(
    async ({
      functionName,
      args = [],
    }: WriteRequest<TAbi>): Promise<Hex | undefined> => {
      setIsPending(true);
      setError(null);
      setHash(undefined);
      setPendingArgs(args);

      try {
        // Per-function argument types are lost crossing this generic boundary; the
        // function name is still checked against the ABI. Passing `chainId` makes wagmi
        // refuse the call if the wallet sits on another network.
        const request = {
          address,
          abi,
          functionName,
          args,
          chainId: registeredChainId(),
        };
        // TODO(slice 7): remove when the legacy wagmi Register is deleted
        const sent = await writeContractAsync(
          request as unknown as Parameters<typeof writeContractAsync>[0],
        );
        setHash(sent);
        return sent;
      } catch (cause) {
        setError(cause instanceof Error ? cause : new Error(String(cause)));
        setPendingArgs(undefined);
        return undefined;
      } finally {
        setIsPending(false);
      }
    },
    [writeContractAsync, address, abi],
  );

  return { write, reset, hash, isPending, error, pendingArgs };
}
