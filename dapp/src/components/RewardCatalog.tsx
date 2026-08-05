"use client";

import { useWaitForTransactionReceipt } from "wagmi";

import { useCatalog } from "@/lib/useCatalog";
import { useTokenWrite } from "@/lib/useTokenWrite";

export function RewardCatalog({ balance }: { balance: bigint | undefined }) {
  const { rewards, total, isLoading } = useCatalog();

  const { write, hash, isPending, error, pendingArgs } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const pendingRewardId =
    isPending || isConfirming ? (pendingArgs?.[0] as bigint | undefined) : undefined;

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
                onClick={() => write({ functionName: "redeem", args: [id] })}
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
