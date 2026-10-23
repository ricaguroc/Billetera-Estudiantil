"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { useContractAction } from "../hooks/useContractAction";
import { classroomChainConfig } from "../lib/chain";
import { classToken } from "../lib/contracts";
import { shortAddress } from "../lib/format";
import { OrderStatus } from "../lib/orderCache";
import { isReleasable, releasableChunk } from "../lib/releasing";
import { describeCountdown, secondsRemaining } from "../lib/time";
import { useClassCatalog } from "../lib/useClassCatalog";
import { useClassOrders, type ClassOrder } from "../lib/useClassOrders";
import { useLatestBlock } from "../lib/useLatestBlock";
import { ActionStatus, submitLabel } from "./ActionStatus";
import { OrderQr } from "./OrderQr";

const HISTORY_PAGE = 20;

const TERMINAL_LABELS: Record<number, string> = {
  [OrderStatus.Delivered]: "Entregado",
  [OrderStatus.Rejected]: "Rechazado",
  [OrderStatus.Expired]: "Vencido",
  [OrderStatus.Refunded]: "Reembolsado",
};

function statusText(
  order: ClassOrder,
  timestamp: bigint | undefined,
  busy: boolean,
): string {
  if (busy) return "Procesando tu acción…";
  if (order.status === OrderStatus.Waiting) {
    if (isReleasable(order, timestamp)) return "Vencido, reserva sin liberar";
    const left =
      timestamp === undefined ? undefined : secondsRemaining(order.expiresAt, timestamp);
    return left === undefined
      ? "Esperando pago"
      : `Esperando pago (vence en ${describeCountdown(left)})`;
  }
  if (order.status === OrderStatus.Paid) {
    const who = order.payerLabel || shortAddress(order.payer);
    return `Pagado por ${who}`;
  }
  return TERMINAL_LABELS[order.status] ?? "Desconocido";
}

/** Re-reads the order tail right away instead of waiting for the next poll. */
function useRefreshOrdersOn(trigger: boolean, cls: Address) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (trigger) {
      void queryClient.invalidateQueries({
        queryKey: ["classroom", "orders", classroomChainConfig.id, cls],
      });
    }
  }, [trigger, queryClient, cls]);
}

type RowProps = {
  cls: Address;
  order: ClassOrder;
  rewardName: string;
  isOwner: boolean;
  timestamp: bigint | undefined;
  symbol: string | undefined;
  qrOpen: boolean;
  onToggleQr: () => void;
};

function OrderRow({
  cls,
  order,
  rewardName,
  isOwner,
  timestamp,
  symbol,
  qrOpen,
  onToggleQr,
}: RowProps) {
  const action = useContractAction(classToken(cls));

  useRefreshOrdersOn(action.isConfirmed || action.errorMessage !== undefined, cls);

  const waiting = order.status === OrderStatus.Waiting;
  const open = waiting || order.status === OrderStatus.Paid;
  const payable = waiting && !isReleasable(order, timestamp);

  function settle(functionName: "deliverOrder" | "rejectOrder") {
    return () => {
      action.reset();
      void action.write({ functionName, args: [order.id] });
    };
  }

  return (
    <li className="flex flex-col gap-1 border-b pb-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          #{order.id.toString()} · {order.label} · {rewardName}
        </span>
        <span>{order.amount.toString()} monedas</span>
      </div>
      <p className="text-xs opacity-80">{statusText(order, timestamp, action.isConfirming)}</p>
      {order.status === OrderStatus.Paid && order.mismatch && (
        <p className="w-fit rounded border border-amber-500 px-2 py-0.5 text-xs text-amber-600">
          El pagador no es la billetera vinculada a {order.label}
          {order.payerLabel ? ` (es la de ${order.payerLabel})` : ""}.
        </p>
      )}
      {order.note && <p className="text-xs opacity-60">Nota: {order.note}</p>}

      {payable && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onToggleQr}
            className="w-fit rounded border px-2 py-1 text-xs"
          >
            {qrOpen ? "Ocultar QR" : "Mostrar QR"}
          </button>
          {qrOpen && (
            <OrderQr
              token={cls}
              orderAddress={order.orderAddress}
              amount={order.amount}
              expiresAt={order.expiresAt}
              symbol={symbol}
            />
          )}
        </div>
      )}

      {isOwner && open && (
        <div className="flex flex-wrap gap-2">
          {order.status === OrderStatus.Paid && (
            <button
              type="button"
              onClick={settle("deliverOrder")}
              disabled={action.isBusy || action.isConfirmed}
              className="rounded border px-2 py-1 text-xs disabled:opacity-50"
            >
              {submitLabel(action, "Entregar")}
            </button>
          )}
          <button
            type="button"
            onClick={settle("rejectOrder")}
            disabled={action.isBusy || action.isConfirmed}
            className="rounded border px-2 py-1 text-xs disabled:opacity-50"
          >
            {submitLabel(
              action,
              order.status === OrderStatus.Paid ? "Rechazar y reembolsar" : "Rechazar",
            )}
          </button>
        </div>
      )}
      <ActionStatus {...action} successMessage="Listo." />
    </li>
  );
}

/** Owner-only: releases the reservations of expired orders, at most 50 ids per transaction. */
function ReleaseExpired({
  cls,
  orders,
  timestamp,
}: {
  cls: Address;
  orders: readonly ClassOrder[];
  timestamp: bigint | undefined;
}) {
  const action = useContractAction(classToken(cls));
  const { ids, total } = releasableChunk(orders, timestamp);
  // Chunk sent in the last click: stay disabled after confirmation until the refetch
  // changes the chunk, so the same ids are never submitted twice.
  const key = ids.join(",");
  const [sentKey, setSentKey] = useState<string | null>(null);
  const alreadySent = action.isConfirmed && sentKey === key;

  // `expireOrders` is strict: if someone expired an id first it reverts with `NotExpirable`.
  // Refetching the tail recomputes the chunk from fresh data, so the next click works.
  useRefreshOrdersOn(action.isConfirmed || action.errorMessage !== undefined, cls);

  if (total === 0 && !action.isConfirmed && !action.errorMessage) return null;

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={ids.length === 0 || action.isBusy || alreadySent}
        onClick={() => {
          action.reset();
          setSentKey(key);
          void action.write({ functionName: "expireOrders", args: [ids] });
        }}
        className="w-fit rounded border px-3 py-1.5 text-xs disabled:opacity-50"
      >
        {submitLabel(action, `Liberar vencidas (${total})`)}
      </button>
      {total > ids.length && (
        <p className="text-xs opacity-60">
          Se liberan {ids.length} por vez; repite la acción para el resto.
        </p>
      )}
      <ActionStatus {...action} successMessage="Reservas liberadas." />
    </div>
  );
}

type Props = { cls: Address; isOwner: boolean };

/** Orders of the class: open ones first, history paginated. Actions are owner-only (TC-8). */
export function OrderList({ cls, isOwner }: Props) {
  const { data: orders, isLoading, error } = useClassOrders(cls);
  const { data: rewards } = useClassCatalog(cls);
  const { timestamp } = useLatestBlock();
  const { data: symbol } = useReadContract({ ...classToken(cls), functionName: "symbol" });
  const [shown, setShown] = useState(HISTORY_PAGE);
  // Only one QR open at a time. It lives here (not in the create form) so it survives
  // reloads and follows block-time expiry; each time a new payable order shows up it takes over.
  const [qr, setQr] = useState<{ seen: bigint | undefined; open: bigint | null }>({
    seen: undefined,
    open: null,
  });

  const newestFirst = [...(orders ?? [])].reverse();
  const openOrders = newestFirst.filter(
    (order) => order.status === OrderStatus.Waiting || order.status === OrderStatus.Paid,
  );
  const history = newestFirst.filter(
    (order) => order.status !== OrderStatus.Waiting && order.status !== OrderStatus.Paid,
  );
  const newestPayable = openOrders.find(
    (order) => order.status === OrderStatus.Waiting && !isReleasable(order, timestamp),
  );

  const newestId = newestPayable?.id;
  if (newestId !== qr.seen) setQr({ seen: newestId, open: newestId ?? null });

  const nameOf = (rewardId: number) =>
    rewards?.find((reward) => reward.id === BigInt(rewardId))?.rewardName ?? `Premio ${rewardId}`;

  function renderRow(order: ClassOrder) {
    return (
      <OrderRow
        key={order.id.toString()}
        cls={cls}
        order={order}
        rewardName={nameOf(order.rewardId)}
        isOwner={isOwner}
        timestamp={timestamp}
        symbol={symbol}
        qrOpen={qr.open === order.id}
        onToggleQr={() =>
          setQr((current) => ({
            ...current,
            open: current.open === order.id ? null : order.id,
          }))
        }
      />
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Pedidos</h3>

      {isLoading && <p className="text-sm opacity-70">Cargando pedidos…</p>}
      {error && <p className="text-sm text-red-500">No se pudieron leer los pedidos.</p>}
      {orders && orders.length === 0 && (
        <p className="text-sm opacity-70">Todavía no hay pedidos.</p>
      )}

      {isOwner && orders && <ReleaseExpired cls={cls} orders={orders} timestamp={timestamp} />}

      {openOrders.length > 0 && (
        <>
          <h4 className="text-xs font-medium opacity-70">Abiertos</h4>
          <ul className="flex flex-col gap-3">{openOrders.map(renderRow)}</ul>
        </>
      )}

      {history.length > 0 && (
        <>
          <h4 className="text-xs font-medium opacity-70">Historial</h4>
          <ul className="flex flex-col gap-3">{history.slice(0, shown).map(renderRow)}</ul>
          {history.length > shown && (
            <button
              type="button"
              onClick={() => setShown((value) => value + HISTORY_PAGE)}
              className="w-fit rounded border px-3 py-1.5 text-xs"
            >
              Mostrar más
            </button>
          )}
        </>
      )}
    </section>
  );
}
