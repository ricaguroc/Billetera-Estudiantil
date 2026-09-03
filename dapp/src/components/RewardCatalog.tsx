"use client";

import { useWaitForTransactionReceipt } from "wagmi";

import { useCatalog } from "@/lib/useCatalog";
import { useTokenWrite } from "@/lib/useTokenWrite";

type Props = { classId: number; balance: bigint | undefined };

export function RewardCatalog({ classId, balance }: Props) {
  const { rewards, total, isLoading } = useCatalog(classId);

  const { write, hash, isPending, error, pendingArgs } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const pendingRewardId =
    isPending || isConfirming ? (pendingArgs?.[0] as bigint | undefined) : undefined;

  if (total === 0) {
    return (
      <p className="text-sm opacity-70">
        {isLoading ? "Cargando el catálogo…" : "El catálogo está vacío."}
      </p>
    );
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3">
      <h2 className="text-sm font-medium">Canje de recompensas</h2>

      <ul className="flex flex-col gap-2">
        {rewards.map(({ id, reward }) => {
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
                  {!reward.active && " · inactiva"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => write({ functionName: "redeem", args: [id] })}
                disabled={!reward.active || outOfStock || cannotAfford || isBusy}
                className="shrink-0 rounded border px-3 py-1.5 text-sm disabled:opacity-40"
                title={
                  !reward.active
                    ? "Esta recompensa no está disponible"
                    : outOfStock
                      ? "Sin stock"
                      : cannotAfford
                        ? "No te alcanzan los CCL"
                        : undefined
                }
              >
                {isBusy ? "…" : "Canjear"}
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
