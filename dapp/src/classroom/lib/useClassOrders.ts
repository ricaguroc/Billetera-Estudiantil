"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address, ContractFunctionReturnType } from "viem";
import { useConfig } from "wagmi";
import { readContract } from "wagmi/actions";

import { classroomChainConfig } from "./chain";
import { classToken } from "./contracts";
import { BLOCK_POLL_MS, LIST_POLL_MS } from "./polling";
import {
  OrderStatus,
  emptyOrderCache,
  probeId,
  syncOrders,
  type OrderCache,
} from "./orderCache";
import { classTokenAbi } from "@/contracts/classToken";

export type ClassOrder = ContractFunctionReturnType<
  typeof classTokenAbi,
  "view",
  "getOrders"
>[number];

/**
 * Terminal-order cache and watermark per (chainId, class). Module level on purpose: it
 * survives remounts of the dashboard, so switching classes back and forth does not rescan
 * history. See `orderCache.ts` for the page size and the watermark rule.
 */
const caches = new Map<string, OrderCache<ClassOrder>>();

function cacheKey(cls: Address): string {
  return `${classroomChainConfig.id}:${cls.toLowerCase()}`;
}

/** Every order of the class, reading only the tail after the cached terminal prefix. */
export function useClassOrders(cls: Address | undefined) {
  const config = useConfig();

  return useQuery({
    queryKey: ["classroom", "orders", classroomChainConfig.id, cls],
    enabled: Boolean(cls),
    queryFn: async (): Promise<ClassOrder[]> => {
      if (!cls) return [];
      const target = classToken(cls);
      const key = cacheKey(cls);

      const cached = caches.get(key);
      const cachedProbeId = cached ? probeId(cached) : undefined;

      // One round trip: the count plus a re-read of the highest cached order, so a chain
      // reset onto a chain with at least as many orders is detected too.
      const [total, probePage] = await Promise.all([
        readContract(config, { ...target, functionName: "orderCount" }),
        cachedProbeId === undefined
          ? Promise.resolve(undefined)
          : readContract(config, {
              ...target,
              functionName: "getOrders",
              args: [cachedProbeId, 1n],
            }).catch(() => undefined),
      ]);

      const { orders, cache } = await syncOrders(
        cached ?? emptyOrderCache<ClassOrder>(),
        total,
        (start, count) =>
          readContract(config, {
            ...target,
            functionName: "getOrders",
            args: [start, BigInt(count)],
          }),
        probePage?.[0],
      );

      caches.set(key, cache);
      return orders;
    },
    // 2 s while an order is open (a payment may land at any block), 5 s otherwise.
    refetchInterval: (query) =>
      query.state.data?.some(
        (order) => order.status === OrderStatus.Waiting && !order.expired,
      )
        ? BLOCK_POLL_MS
        : LIST_POLL_MS,
  });
}
