"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address, ContractFunctionReturnType } from "viem";
import { useConfig } from "wagmi";
import { readContract } from "wagmi/actions";

import { classTokenAbi } from "@/contracts/classToken";
import { classroomChainConfig } from "./chain";
import { classToken } from "./contracts";
import { LIST_POLL_MS } from "./polling";

const ROSTER_PAGE_SIZE = 50n;

export type RosterEntry = ContractFunctionReturnType<
  typeof classTokenAbi,
  "view",
  "getStudents"
>[number];

/** The whole roster, read in pages of 50. The UI paginates what it shows. */
export function useClassRoster(cls: Address | undefined) {
  const config = useConfig();

  return useQuery({
    queryKey: ["classroom", "roster", classroomChainConfig.id, cls],
    enabled: Boolean(cls),
    refetchInterval: LIST_POLL_MS,
    queryFn: async (): Promise<RosterEntry[]> => {
      if (!cls) return [];
      const target = classToken(cls);
      const total = await readContract(config, {
        ...target,
        functionName: "studentCount",
      });

      const entries: RosterEntry[] = [];
      for (let start = 0n; start < total; start += ROSTER_PAGE_SIZE) {
        const page = await readContract(config, {
          ...target,
          functionName: "getStudents",
          args: [start, ROSTER_PAGE_SIZE],
        });
        if (page.length === 0) break;
        entries.push(...page);
      }
      return entries;
    },
  });
}
