"use client";

import { useReadContract } from "wagmi";

import { type Class, token } from "@/lib/token";

export type ClassEntry = { id: number; classData: Class };

/**
 * Every class this deployment has ever created, in one eth_call.
 *
 * `getClasses` returns the whole array because position in it is the classId — there is no
 * separate id field to pair up, unlike rewards and redemptions.
 */
export function useClasses() {
  const { data, isLoading } = useReadContract({
    ...token,
    functionName: "getClasses",
    query: { refetchInterval: 4000 },
  });

  const classes: ClassEntry[] = (data ?? []).map((classData, id) => ({
    id,
    classData,
  }));

  return { classes, isLoading };
}

/** A single class, read directly rather than found by filtering `useClasses`. */
export function useClass(classId: number | null | undefined) {
  const { data, isLoading, error } = useReadContract({
    ...token,
    functionName: "getClass",
    args: classId !== null && classId !== undefined ? [BigInt(classId)] : undefined,
    query: { enabled: classId !== null && classId !== undefined },
  });

  return { classData: data, isLoading, error };
}
