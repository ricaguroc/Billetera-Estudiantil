"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address, ContractFunctionReturnType } from "viem";
import { useConfig } from "wagmi";
import { readContract } from "wagmi/actions";

import { classTokenAbi } from "@/contracts/classToken";
import { classroomChainConfig } from "./chain";
import { classToken } from "./contracts";
import { LIST_POLL_MS } from "./polling";

/** `getRewards` is capped at 50 per call by the contract. */
const REWARD_PAGE_SIZE = 50n;

export type ClassReward = ContractFunctionReturnType<
  typeof classTokenAbi,
  "view",
  "getRewards"
>[number] & { id: bigint };

/** All rewards of the class (stored stock). The reward id is its position in the list. */
export function useClassCatalog(cls: Address | undefined) {
  const config = useConfig();

  return useQuery({
    queryKey: ["classroom", "catalog", classroomChainConfig.id, cls],
    enabled: Boolean(cls),
    refetchInterval: LIST_POLL_MS,
    queryFn: async (): Promise<ClassReward[]> => {
      if (!cls) return [];
      const target = classToken(cls);
      const total = await readContract(config, { ...target, functionName: "rewardCount" });

      const rewards: ClassReward[] = [];
      for (let start = 0n; start < total; start += REWARD_PAGE_SIZE) {
        const page = await readContract(config, {
          ...target,
          functionName: "getRewards",
          args: [start, REWARD_PAGE_SIZE],
        });
        if (page.length === 0) break;
        page.forEach((reward, index) => {
          rewards.push({ ...reward, id: start + BigInt(index) });
        });
      }
      return rewards;
    },
  });
}
