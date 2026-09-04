"use client";

import { useEffect } from "react";
import type { Address } from "viem";
import { useWaitForTransactionReceipt } from "wagmi";

import { RedemptionStatus } from "@/lib/token";
import { useCatalog } from "@/lib/useCatalog";
import { useRedemptions } from "@/lib/useRedemptions";
import { useRoster } from "@/lib/useRoster";
import { useTokenWrite } from "@/lib/useTokenWrite";

/** Enough of an address to tell two apart, for a student whose name we cannot resolve. */
function shorten(account: Address) {
  return `${account.slice(0, 6)}…${account.slice(-4)}`;
}

type Props = {
  classId: number;
  /** Only the owner may fulfil, so only the owner is offered the button. */
  isTeacher: boolean;
  /** The signed-in account, marked in the list so a student finds their own rows. */
  viewer: Address | undefined;
};

/**
 * A class's redemption ledger — every student in it sees every row.
 *
 * Showing it to everyone is a decision the chain has already made: `getRedemption` is a
 * public view and the `RewardRedeemed` logs are readable by anyone with the node's URL.
 * Hiding rows in the interface would not make them private, it would only teach students
 * that a public ledger is somehow discreet.
 *
 * The list is also where the teacher closes the loop: a redemption burns the tokens
 * immediately but the prize changes hands in the classroom, so it stays pending until the
 * teacher confirms delivery.
 */
export function RedemptionHistory({ classId, isTeacher, viewer }: Props) {
  const { redemptions, total, isLoading, refetch } = useRedemptions(classId);
  const { rewards } = useCatalog(classId);
  const { students } = useRoster(classId);

  const { write, hash, isPending, error, pendingArgs } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  // The ledger already polls, but a teacher who just marked a prize delivered should see it
  // flip to "entregado" now, not on the next poll — so refresh the list the instant the
  // transaction confirms.
  useEffect(() => {
    if (isSuccess) refetch();
  }, [isSuccess, refetch]);

  const pendingId =
    isPending || isConfirming ? (pendingArgs?.[0] as bigint | undefined) : undefined;

  const nameOf = new Map(
    students.map((student) => [student.account.toLowerCase(), student.name]),
  );

  if (total === 0) {
    return (
      <section className="flex w-full max-w-md flex-col gap-2">
        <h2 className="text-sm font-medium">Historial de canjes</h2>
        <p className="text-sm opacity-70">
          {isLoading ? "Cargando el historial…" : "Todavía no se canjeó nada."}
        </p>
      </section>
    );
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3">
      <h2 className="text-sm font-medium">Historial de canjes</h2>

      <ul className="flex flex-col gap-2">
        {redemptions.map(({ id, redemption }) => {
          const isFulfilled = redemption.status === RedemptionStatus.Fulfilled;
          const isBusy = pendingId === id;
          const isViewer =
            viewer !== undefined &&
            viewer.toLowerCase() === redemption.student.toLowerCase();

          // A released seat's name is filtered out of the roster (`useRoster`), so a
          // redemption made before the release falls back to the shortened address —
          // the same way it would for any account no name could ever be found for.
          const studentName =
            nameOf.get(redemption.student.toLowerCase()) ?? shorten(redemption.student);
          const rewardName =
            rewards.find((entry) => entry.id === redemption.rewardId)?.reward.name ??
            `Recompensa #${redemption.rewardId.toString()}`;

          return (
            <li
              key={id.toString()}
              className="flex items-center justify-between gap-3 rounded border p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm">
                  <span className="font-medium">{studentName}</span>
                  {isViewer && <span className="opacity-60"> · vos</span>}
                </p>
                <p className="truncate text-xs opacity-70">
                  {rewardName} · {redemption.cost.toString()} CCL ·{" "}
                  {isFulfilled ? "entregado" : "pendiente"}
                </p>
              </div>

              {isTeacher && !isFulfilled && (
                <button
                  type="button"
                  onClick={() =>
                    write({ functionName: "fulfillRedemption", args: [id] })
                  }
                  disabled={isBusy}
                  className="shrink-0 rounded border px-3 py-1.5 text-sm disabled:opacity-40"
                >
                  {isBusy ? "…" : "Marcar como entregado"}
                </button>
              )}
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
