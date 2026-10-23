"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { MAX_UINT32, parsePositiveNumber } from "../lib/numbers";
import { OrderStatus } from "../lib/orderCache";
import { isExpiredAt } from "../lib/time";
import { useClassCatalog, type ClassReward } from "../lib/useClassCatalog";
import { useClassOrders, type ClassOrder } from "../lib/useClassOrders";
import { useLatestBlock } from "../lib/useLatestBlock";
import { ActionStatus, submitLabel } from "./ActionStatus";
import { EditRewardForm } from "./EditRewardForm";

/**
 * Effective stock = stored `available` + Waiting orders of the reward that are already
 * expired. Expiry is judged by the contract's `expired` flag or the latest BLOCK timestamp
 * (D9), never the browser clock. Until a block is known, only the flag is trusted.
 */
export function effectiveStock(
  reward: ClassReward,
  orders: readonly ClassOrder[],
  blockTimestamp: bigint | undefined,
): bigint {
  const expiredWaiting = orders.filter(
    (order) =>
      BigInt(order.rewardId) === reward.id &&
      order.status === OrderStatus.Waiting &&
      (order.expired ||
        (blockTimestamp !== undefined && isExpiredAt(order.expiresAt, blockTimestamp))),
  ).length;
  return BigInt(reward.available) + BigInt(expiredWaiting);
}

function RestockForm({ cls, rewardId }: { cls: Address; rewardId: bigint }) {
  const action = useContractAction(classToken(cls));
  const [value, setValue] = useState("");

  const parsed = parsePositiveNumber(value);
  const valid = parsed !== undefined && parsed <= MAX_UINT32;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || parsed === undefined) return;
    const sent = await action.write({
      functionName: "restock",
      args: [rewardId, Number(parsed)],
    });
    if (sent) setValue("");
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          value={value}
          onChange={(event) => {
            action.reset();
            setValue(event.target.value);
          }}
          inputMode="numeric"
          placeholder="+ unidades"
          aria-label="Unidades a sumar"
          className="w-28 rounded border px-2 py-1 text-xs"
        />
        <button
          type="submit"
          disabled={!valid || action.isBusy}
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          {submitLabel(action, "Sumar")}
        </button>
      </div>
      <ActionStatus {...action} successMessage="Existencias actualizadas." />
    </form>
  );
}

type Props = { cls: Address; isOwner: boolean };

export function ClassRewardCatalog({ cls, isOwner }: Props) {
  const { data: rewards, isLoading, error } = useClassCatalog(cls);
  const { data: orders } = useClassOrders(cls);
  const { timestamp } = useLatestBlock();

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Premios</h3>

      {isLoading && <p className="text-sm opacity-70">Cargando premios…</p>}
      {error && <p className="text-sm text-red-500">No se pudo leer el catálogo.</p>}
      {rewards && rewards.length === 0 && (
        <p className="text-sm opacity-70">Todavía no hay premios en el catálogo.</p>
      )}

      <ul className="flex flex-col gap-3">
        {(rewards ?? []).map((reward) => {
          const effective = effectiveStock(reward, orders ?? [], timestamp);
          return (
            <li key={reward.id.toString()} className="flex flex-col gap-1 border-b pb-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {reward.rewardName}
                  {!reward.active && <span className="ml-2 text-xs opacity-60">(desactivado)</span>}
                </span>
                <span>{reward.price.toString()} monedas</span>
              </div>
              <p className="text-xs opacity-70">
                Existencias efectivas: {effective.toString()} (guardadas {reward.available},
                reservadas {reward.reserved}). Canjes: {reward.redeemed}.
              </p>
              {isOwner && <RestockForm cls={cls} rewardId={reward.id} />}
              {isOwner && <EditRewardForm cls={cls} reward={reward} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
