"use client";

import type { Address } from "viem";

import { OrderStatus } from "../lib/orderCache";
import { describeSpan, isApproachingRefund } from "../lib/time";
import { useClassCatalog } from "../lib/useClassCatalog";
import { useClassOrders } from "../lib/useClassOrders";
import { useClassStats } from "../lib/useClassStats";
import { useLatestBlock } from "../lib/useLatestBlock";
import { ClassCreateRewardForm } from "./ClassCreateRewardForm";
import { ClassRewardCatalog } from "./ClassRewardCatalog";
import { ClassRoster } from "./ClassRoster";
import { CreateOrderForm } from "./CreateOrderForm";
import { OrderList } from "./OrderList";
import { StudentGuide } from "./StudentGuide";
import { ClassTransferForm } from "./ClassTransferForm";
import { MaxSupplyForm } from "./MaxSupplyForm";
import { MintForm } from "./MintForm";
import { StaleWindowForm } from "./StaleWindowForm";

function Figure({ label, value }: { label: string; value: bigint }) {
  return (
    <div className="flex flex-col rounded border p-3">
      <span className="text-xs opacity-60">{label}</span>
      <span className="text-lg font-semibold">{value.toString()}</span>
    </div>
  );
}

type Props = { cls: Address; account: Address; isOwner: boolean | undefined };

/** Per-class dashboard (TC-5, TC-6) plus the owner tools, roster and catalog. */
export function ClassDashboard({ cls, account, isOwner }: Props) {
  const { data: stats, isLoading, error } = useClassStats(cls);
  const { data: rewards } = useClassCatalog(cls);
  const { data: orders } = useClassOrders(cls);
  const { timestamp } = useLatestBlock();

  const owner = isOwner === true;

  const approaching =
    timestamp === undefined
      ? []
      : (orders ?? []).filter(
          (order) =>
            order.status === OrderStatus.Paid &&
            isApproachingRefund(order.refundableAt, timestamp),
        );

  return (
    <div className="flex w-full flex-col gap-4">
      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">Resumen</h3>
        {isLoading && <p className="text-sm opacity-70">Cargando datos de la clase…</p>}
        {error && <p className="text-sm text-red-500">No se pudieron leer los datos de la clase.</p>}

        {stats && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Figure label="Creadas (acumulado)" value={stats.mintedTotal} />
              <Figure label="Quemadas" value={stats.burnedTotal} />
              <Figure label="Suministro" value={stats.supply} />
              <Figure label="Capacidad restante" value={stats.cap - stats.supply} />
              <Figure label="Circulante" value={stats.supply - stats.escrow} />
              <Figure label="En depósito" value={stats.escrow} />
            </div>

            <p className="text-xs opacity-70">
              Conciliación: creadas {stats.mintedTotal.toString()} = circulante{" "}
              {(stats.supply - stats.escrow).toString()} + en depósito {stats.escrow.toString()} +
              quemadas {stats.burnedTotal.toString()}
              {stats.mintedTotal ===
              stats.supply - stats.escrow + stats.escrow + stats.burnedTotal
                ? " (coincide)."
                : " (NO coincide)."}
            </p>

            {stats.escrow !== stats.escrowBalance && (
              <p role="alert" className="rounded border border-red-500 p-3 text-sm text-red-500">
                Alerta: el total en depósito ({stats.escrow.toString()}) no coincide con el saldo
                real de la clase ({stats.escrowBalance.toString()}). Revisa los movimientos.
              </p>
            )}
          </>
        )}
      </section>

      {rewards && rewards.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">Canjes por premio</h3>
          <ul className="text-sm">
            {rewards.map((reward) => (
              <li key={reward.id.toString()} className="flex justify-between">
                <span>{reward.rewardName}</span>
                <span>{reward.redeemed}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {approaching.length > 0 && timestamp !== undefined && (
        <section className="flex flex-col gap-1 rounded border border-amber-500 p-3">
          <h3 className="text-sm font-medium">Pedidos pagados cerca de su plazo de reembolso</h3>
          <p className="text-xs opacity-70">
            Cualquiera puede reembolsar un pedido pagado cuando llega su propio plazo. Entrégalo
            o recházalo antes.
          </p>
          <ul className="text-sm">
            {approaching.map((order) => (
              <li key={order.id.toString()}>
                Pedido {order.id.toString()} ({order.label}):{" "}
                {order.refundableAt <= timestamp
                  ? "ya se puede reembolsar"
                  : `se puede reembolsar en ${describeSpan(order.refundableAt - timestamp)}`}
              </li>
            ))}
          </ul>
        </section>
      )}

      {owner && (
        <div className="grid gap-4 sm:grid-cols-2">
          <MintForm cls={cls} />
          <ClassTransferForm cls={cls} account={account} />
          <MaxSupplyForm cls={cls} />
          <StaleWindowForm cls={cls} />
        </div>
      )}

      <ClassRoster cls={cls} isOwner={owner} />
      <ClassRewardCatalog cls={cls} isOwner={owner} />
      {owner && <ClassCreateRewardForm cls={cls} />}
      <CreateOrderForm cls={cls} isOwner={owner} />
      <OrderList cls={cls} isOwner={owner} />
      <StudentGuide cls={cls} />
    </div>
  );
}
