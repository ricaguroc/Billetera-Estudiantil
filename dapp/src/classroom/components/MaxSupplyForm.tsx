"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { parsePositiveNumber } from "../lib/numbers";
import { useClassStats } from "../lib/useClassStats";
import { ActionStatus, submitLabel } from "./ActionStatus";

/** Owner-only: changes the maximum supply. It can never go below the current supply. */
export function MaxSupplyForm({ cls }: { cls: Address }) {
  const { data: stats } = useClassStats(cls);
  const action = useContractAction(classToken(cls));
  const [value, setValue] = useState("");

  const parsed = parsePositiveNumber(value);
  const belowSupply = parsed !== undefined && stats !== undefined && parsed < stats.supply;
  const canSubmit = parsed !== undefined && !belowSupply;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsed === undefined) return;
    await action.write({ functionName: "setMaxSupply", args: [parsed] });
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Suministro máximo</h3>
      {stats && (
        <p className="text-xs opacity-60">
          Máximo actual: {stats.cap.toString()}. Suministro actual: {stats.supply.toString()}.
        </p>
      )}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Nuevo máximo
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
        {belowSupply && (
          <p className="text-xs text-red-500">
            El máximo no puede ser menor que el suministro actual.
          </p>
        )}
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Cambiar máximo")}
        </button>
        <ActionStatus {...action} successMessage="Máximo actualizado." />
      </form>
    </section>
  );
}
