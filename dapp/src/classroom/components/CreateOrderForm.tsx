"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { zeroAddress, type Address } from "viem";

import { classroomChainConfig } from "../lib/chain";
import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { byteLength } from "../lib/labels";
import { parseWholeNumber } from "../lib/numbers";
import { expiredIdsFor } from "../lib/releasing";
import { useClassCatalog } from "../lib/useClassCatalog";
import { useClassOrders } from "../lib/useClassOrders";
import { useClassRoster } from "../lib/useClassRoster";
import { useLatestBlock } from "../lib/useLatestBlock";
import { ActionStatus, submitLabel } from "./ActionStatus";
import { effectiveStock } from "./ClassRewardCatalog";

const MAX_NOTE_BYTES = 140;
const DEFAULT_TTL_MINUTES = "15";
/** Contract bounds on the order lifetime: 60 s to 30 days, entered here in whole minutes. */
const MIN_TTL_MINUTES = 1n;
const MAX_TTL_MINUTES = 30n * 24n * 60n;

type Props = { cls: Address; isOwner: boolean };

/** Owner-only: opens a payment order for a roster student and shows its QR (TC-4, TC-8). */
export function CreateOrderForm({ cls, isOwner }: Props) {
  const action = useContractAction(classToken(cls));
  const { data: roster } = useClassRoster(cls);
  const { data: rewards } = useClassCatalog(cls);
  const { data: orders } = useClassOrders(cls);
  const { timestamp } = useLatestBlock();
  const queryClient = useQueryClient();

  const [label, setLabel] = useState("");
  const [rewardId, setRewardId] = useState("");
  const [ttl, setTtl] = useState(DEFAULT_TTL_MINUTES);
  const [note, setNote] = useState("");

  // The QR lives in the order list (one place, survives reloads); refetch so the new order
  // shows up there right away.
  const confirmed = action.isConfirmed;
  useEffect(() => {
    if (confirmed) {
      void queryClient.invalidateQueries({
        queryKey: ["classroom", "orders", classroomChainConfig.id, cls],
      });
    }
  }, [confirmed, queryClient, cls]);

  if (!isOwner) return null;

  const orderList = orders ?? [];
  const available = (rewards ?? []).filter(
    (reward) => reward.active && effectiveStock(reward, orderList, timestamp) > 0n,
  );
  const reward = available.find((candidate) => candidate.id.toString() === rewardId);

  const ttlMinutes = parseWholeNumber(ttl);
  const ttlValid =
    ttlMinutes !== undefined && ttlMinutes >= MIN_TTL_MINUTES && ttlMinutes <= MAX_TTL_MINUTES;
  const noteBytes = byteLength(note.trim());
  const noteValid = noteBytes <= MAX_NOTE_BYTES;
  const expiredIds = reward ? expiredIdsFor(reward, orderList, timestamp) : undefined;
  const canSubmit =
    label !== "" && reward !== undefined && ttlValid && noteValid && expiredIds !== undefined;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || !reward || expiredIds === undefined || ttlMinutes === undefined) return;
    // createOrder(rewardId, label, note, ttlSeconds, expiredIds)
    await action.write({
      functionName: "createOrder",
      args: [reward.id, label, note.trim(), ttlMinutes * 60n, expiredIds],
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Crear pedido</h3>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Alumno
          <select
            value={label}
            onChange={(event) => {
              action.reset();
              setLabel(event.target.value);
            }}
            className="rounded border px-3 py-2 text-sm"
          >
            <option value="">Elige un alumno</option>
            {(roster ?? []).map((student) => (
              <option key={student.label} value={student.label}>
                {student.label}
                {student.wallet === zeroAddress ? " (sin billetera)" : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs opacity-80">
          Premio
          <select
            value={rewardId}
            onChange={(event) => {
              action.reset();
              setRewardId(event.target.value);
            }}
            className="rounded border px-3 py-2 text-sm"
          >
            <option value="">Elige un premio</option>
            {available.map((candidate) => (
              <option key={candidate.id.toString()} value={candidate.id.toString()}>
                {candidate.rewardName} ({candidate.price.toString()} monedas)
              </option>
            ))}
          </select>
        </label>
        {available.length === 0 && (
          <p className="text-xs opacity-60">No hay premios activos con existencias.</p>
        )}
        {reward && expiredIds === undefined && (
          <p className="text-xs text-red-500">
            Este premio no tiene existencias disponibles. Actualiza e inténtalo de nuevo.
          </p>
        )}

        <label className="flex flex-col gap-1 text-xs opacity-80">
          Vigencia (minutos)
          <input
            value={ttl}
            onChange={(event) => {
              action.reset();
              setTtl(event.target.value);
            }}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {!ttlValid && (
          <p className="text-xs text-red-500">
            La vigencia debe estar entre 1 minuto y 30 días ({MAX_TTL_MINUTES.toString()} minutos).
          </p>
        )}

        <label className="flex flex-col gap-1 text-xs opacity-80">
          Nota (opcional)
          <input
            value={note}
            onChange={(event) => {
              action.reset();
              setNote(event.target.value);
            }}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {!noteValid && (
          <p className="text-xs text-red-500">
            La nota ocupa {noteBytes} bytes; el máximo es {MAX_NOTE_BYTES} (algunos caracteres
            ocupan más de un byte).
          </p>
        )}

        <button
          type="submit"
          // A confirmed order blocks a second submit until a field changes (which resets the action).
          disabled={!canSubmit || action.isBusy || action.isConfirmed}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Crear pedido")}
        </button>
        <ActionStatus {...action} successMessage="Pedido creado. Su código QR aparece en la lista de pedidos." />
      </form>
    </section>
  );
}
