"use client";

import { useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { type Reward, token } from "@/lib/token";

/**
 * Reads the whole catalog.
 *
 * `rewardCount` is read first because the contract exposes no "give me every reward"
 * call — on-chain storage has no iteration, so the count plus indexed getters is the
 * standard shape. This chain has no Multicall3 deployed, so wagmi falls back to one
 * eth_call per reward; fine for a classroom catalog, not for thousands of items.
 */
function useCatalog() {
  const { data: count } = useReadContract({
    ...token,
    functionName: "rewardCount",
    query: { refetchInterval: 4000 },
  });

  const total = Number(count ?? 0n);

  const { data, isLoading } = useReadContracts({
    contracts: Array.from({ length: total }, (_, id) => ({
      ...token,
      functionName: "getReward" as const,
      args: [BigInt(id)] as const,
    })),
    query: { enabled: total > 0, refetchInterval: 4000 },
  });

  const rewards = (data ?? []).map((entry, id) => ({
    id: BigInt(id),
    // Dynamic contract arrays lose per-item inference, so the struct shape is asserted
    // here against the type mirrored from the contract.
    reward: entry.status === "success" ? (entry.result as unknown as Reward) : undefined,
  }));

  return { rewards, total, isLoading };
}

export function RewardCatalog({ balance }: { balance: bigint | undefined }) {
  const { rewards, total, isLoading } = useCatalog();

  const { writeContract, data: hash, isPending, error, variables } = useWriteContract();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const pendingRewardId =
    isPending || isConfirming ? (variables?.args?.[0] as bigint | undefined) : undefined;

  if (total === 0) {
    return (
      <p className="text-sm opacity-70">
        {isLoading ? "Loading catalog…" : "The catalog is empty."}
      </p>
    );
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3">
      <h2 className="text-sm font-medium">Reward shop</h2>

      <ul className="flex flex-col gap-2">
        {rewards.map(({ id, reward }) => {
          if (!reward) return null;

          const outOfStock = reward.stock === 0n;
          const cannotAfford = balance === undefined || balance < reward.cost;
          const isBusy = pendingRewardId === id;

          return (
            <li
              key={id.toString()}
              className="flex items-center justify-between gap-3 rounded border p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{reward.name}</p>
                <p className="text-xs opacity-70">
                  {reward.cost.toString()} CCL · stock {reward.stock.toString()}
                  {!reward.active && " · inactive"}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  writeContract({ ...token, functionName: "redeem", args: [id] })
                }
                disabled={!reward.active || outOfStock || cannotAfford || isBusy}
                className="shrink-0 rounded border px-3 py-1.5 text-sm disabled:opacity-40"
                title={
                  !reward.active
                    ? "This reward is not available"
                    : outOfStock
                      ? "Out of stock"
                      : cannotAfford
                        ? "Not enough CCL"
                        : undefined
                }
              >
                {isBusy ? "…" : "Redeem"}
              </button>
            </li>
          );
        })}
      </ul>

      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </section>
  );
}
