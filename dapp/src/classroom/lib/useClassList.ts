"use client";

import { zeroAddress, type Address } from "viem";
import { useReadContract } from "wagmi";

import { classFactory, classToken } from "./contracts";
import { LIST_POLL_MS } from "./polling";

/** Classes the account created, in creation order (the factory bounds the list). */
export function useClassList(account: Address | undefined) {
  return useReadContract({
    ...classFactory,
    functionName: "classesOf",
    args: account ? [account] : undefined,
    query: { enabled: Boolean(account), refetchInterval: LIST_POLL_MS },
  });
}

export type ClassInfo = NonNullable<
  ReturnType<typeof useClassList>["data"]
>[number];

/**
 * Owner gating (TC-8): owner actions render only when `owner() == account`.
 * `isOwner` is undefined while loading, so callers should render nothing until it is known.
 */
export function useIsClassOwner(
  cls: Address | undefined,
  account: Address | undefined,
) {
  const { data: owner, isLoading } = useReadContract({
    ...classToken(cls ?? zeroAddress),
    functionName: "owner",
    query: { enabled: Boolean(cls) },
  });

  const isOwner =
    owner && account ? owner.toLowerCase() === account.toLowerCase() : undefined;

  return { owner, isOwner, isLoading };
}
