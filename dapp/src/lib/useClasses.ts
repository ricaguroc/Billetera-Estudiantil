"use client";

import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { classNameHash } from "@/lib/keystore";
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

/**
 * Only the classes a given teacher runs, in the order they opened them.
 *
 * A deployment now hosts classes from many teachers, so the teacher panel reads its own
 * with `getClassesOf` rather than `getClasses`. The contract returns `[ids, classes]` as
 * parallel arrays — ids are not positional here, since a teacher's classes are scattered
 * through the global list — so they are zipped back together into `ClassEntry`s.
 */
export function useTeacherClasses(teacher: Address | undefined) {
  const { data, isLoading } = useReadContract({
    ...token,
    functionName: "getClassesOf",
    args: teacher ? [teacher] : undefined,
    query: { enabled: Boolean(teacher), refetchInterval: 4000 },
  });

  const [ids, classes] = data ?? [[], []];
  const entries: ClassEntry[] = classes.map((classData, i) => ({
    id: Number(ids[i]),
    classData,
  }));

  return { classes: entries, isLoading };
}

/**
 * Resolves a URL fragment to a classId.
 *
 * The class link carries the name (e.g. `#3ro-b-matematica`), so this maps that back to the
 * numeric id everything else is keyed on, via the contract's `classByNameHash`. The fragment
 * is slugged before hashing, so `#3ro B` and `#3ro-b` resolve alike. A purely numeric
 * fragment is treated as an id directly, keeping old `#0` links working.
 *
 * Returns `undefined` while still resolving (or before the fragment is read), `null` when the
 * fragment is empty or names no class, and the id otherwise.
 */
export function useClassIdByName(
  fragment: string | null | undefined,
): number | null | undefined {
  const isNumeric = typeof fragment === "string" && /^\d+$/.test(fragment);
  const hash =
    typeof fragment === "string" && !isNumeric ? classNameHash(fragment) : undefined;

  const { data, isLoading } = useReadContract({
    ...token,
    functionName: "classByNameHash",
    args: hash ? [hash] : undefined,
    query: { enabled: Boolean(hash) },
  });

  if (fragment === undefined) return undefined;
  if (fragment === null) return null;
  if (isNumeric) return Number(fragment);
  if (isLoading || data === undefined) return undefined;

  const [exists, id] = data;
  return exists ? Number(id) : null;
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
