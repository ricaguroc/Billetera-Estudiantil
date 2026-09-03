"use client";

import { useReadContract } from "wagmi";

import { token } from "@/lib/token";

/**
 * The active roster of a class.
 *
 * `getStudents` returns released seats too (`active === false`), because past redemptions
 * and rewards still point at them and a roster that forgot whom it paid would explain
 * nothing. Every caller here — the reward form's student picker, the release action — only
 * ever wants someone still on the roster, so this hook filters those seats out rather than
 * making each caller repeat the check.
 */
export function useRoster(classId: number | null | undefined) {
  const { data, isLoading } = useReadContract({
    ...token,
    functionName: "getStudents",
    args: classId !== null && classId !== undefined ? [BigInt(classId)] : undefined,
    query: { enabled: classId !== null && classId !== undefined, refetchInterval: 4000 },
  });

  const students = (data ?? []).filter((student) => student.active);

  return { students, total: students.length, isLoading };
}
