"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { parseWholeNumber } from "../lib/numbers";
import { useClassStats } from "../lib/useClassStats";
import { ActionStatus, submitLabel } from "./ActionStatus";

const MIN_DAYS = 30n;
const MAX_DAYS = 180n;
const SECONDS_PER_DAY = 86_400n;

/** Owner-only: the days a paid order waits before anyone can refund it (30 to 180). */
export function StaleWindowForm({ cls }: { cls: Address }) {
  const { data: stats } = useClassStats(cls);
  const action = useContractAction(classToken(cls));
  const [value, setValue] = useState("");

  const parsed = parseWholeNumber(value);
  const inRange = parsed !== undefined && parsed >= MIN_DAYS && parsed <= MAX_DAYS;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!inRange || parsed === undefined) return;
    await action.write({ functionName: "setStaleRefundWindow", args: [Number(parsed)] });
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Plazo de reembolso</h3>
      <p className="text-xs opacity-60">
        Días que un pedido pagado espera antes de que cualquiera pueda reembolsarlo. Solo
        afecta a los pagos futuros: los pedidos ya pagados conservan su plazo.
        {stats &&
          ` Plazo actual: ${(BigInt(stats.refundWindow) / SECONDS_PER_DAY).toString()} días.`}
      </p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Días (30 a 180)
          <input
            value={value}
            onChange={(event) => {
              action.reset();
              setValue(event.target.value);
            }}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {parsed !== undefined && !inRange && (
          <p className="text-xs text-red-500">El plazo debe estar entre 30 y 180 días.</p>
        )}
        <button
          type="submit"
          disabled={!inRange || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Cambiar plazo")}
        </button>
        <ActionStatus {...action} successMessage="Plazo actualizado." />
      </form>
    </section>
  );
}
