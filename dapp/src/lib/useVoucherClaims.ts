"use client";

import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import type { Address } from "viem";
import { usePublicClient, useReadContract } from "wagmi";

import { MAX_LOG_SPAN } from "@/lib/rpcAllowlist";
import { token } from "@/lib/token";

/** Blocks per log request; must not exceed the proxy's MAX_LOG_SPAN. */
const LOG_WINDOW = BigInt(MAX_LOG_SPAN);

export type VoucherClaim = {
  /** 1-based card number, as printed; `null` if the card is not in the class list. */
  cardNumber: number | null;
  card: Address;
  student: Address;
  /** The student's name, or `null` if the account is not on the roster. */
  studentName: string | null;
  round: number;
  /** Unix seconds of the block that included the claim; `null` if it could not be read. */
  timestamp: number | null;
  blockNumber: bigint;
  logIndex: number;
};

/**
 * A class's claim history, newest first: who cashed which card, and when.
 *
 * Nothing is stored for this on chain; it is rebuilt from `VoucherClaimed` logs, filtered by
 * class. It reads from block 0, which is fine for the local/private chain this app targets
 * (a few thousand blocks at most) and would need a stored starting block on a long-lived one.
 *
 * Names come from `getStudents`, which keeps released seats, so a claim by a student who
 * was later removed still shows who they were.
 */
export function useVoucherClaims(classId: number, cardAddresses: readonly Address[]) {
  const publicClient = usePublicClient();

  const { data: students } = useReadContract({
    ...token,
    functionName: "getStudents",
    args: [BigInt(classId)],
    query: { refetchInterval: 6000 },
  });

  // Block timestamps never change, so each block is fetched once across polls.
  const timestampCache = useRef(new Map<bigint, number>());

  const { data: logs, isLoading, isError } = useQuery({
    queryKey: ["voucherClaims", classId],
    enabled: Boolean(publicClient),
    refetchInterval: 10000,
    queryFn: async () => {
      // The /rpc proxy refuses open-ended ranges, so resolve "latest" to a number and scan
      // from block 0 in windows of at most LOG_WINDOW blocks (one request on a small chain).
      const latest = await publicClient!.getBlockNumber();
      const found = [];
      for (let from = 0n; from <= latest; from += LOG_WINDOW) {
        const to = from + LOG_WINDOW - 1n < latest ? from + LOG_WINDOW - 1n : latest;
        found.push(
          ...(await publicClient!.getContractEvents({
            ...token,
            eventName: "VoucherClaimed",
            args: { classId: BigInt(classId) },
            fromBlock: from,
            toBlock: to,
          })),
        );
      }

      // One block lookup per distinct block not seen before, for the time shown next to
      // each claim.
      const timestamps = timestampCache.current;
      const missing = [...new Set(found.map((log) => log.blockNumber))].filter(
        (blockNumber) => !timestamps.has(blockNumber),
      );
      const blocks = await Promise.all(
        missing.map((blockNumber) => publicClient!.getBlock({ blockNumber })),
      );
      for (const block of blocks) timestamps.set(block.number, Number(block.timestamp));

      return found.map((log) => ({
        card: log.args.card!,
        student: log.args.student!,
        round: Number(log.args.round!),
        timestamp: timestamps.get(log.blockNumber) ?? null,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      }));
    },
  });

  const names = new Map(
    (students ?? []).map((student) => [student.account.toLowerCase(), student.name]),
  );
  const numbers = new Map(cardAddresses.map((card, i) => [card.toLowerCase(), i + 1]));

  const claims: VoucherClaim[] = (logs ?? [])
    .map((log) => ({
      cardNumber: numbers.get(log.card.toLowerCase()) ?? null,
      card: log.card,
      student: log.student,
      studentName: names.get(log.student.toLowerCase()) ?? null,
      round: log.round,
      timestamp: log.timestamp,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
    }))
    .sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? b.logIndex - a.logIndex
        : a.blockNumber < b.blockNumber
          ? 1
          : -1,
    );

  return { claims, isLoading, isError };
}
