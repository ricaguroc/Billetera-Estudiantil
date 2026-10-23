"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { parsePositiveNumber } from "../lib/numbers";
import { useClassStats } from "../lib/useClassStats";
import { ActionStatus, submitLabel } from "./ActionStatus";
import { RecipientField, isValidRecipient } from "./RecipientField";

/** Owner-only: creates new CCL for a wallet, within the remaining capacity. */
export function MintForm({ cls }: { cls: Address }) {
  const { data: stats } = useClassStats(cls);
  const action = useContractAction(classToken(cls));

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");

  const parsed = parsePositiveNumber(amount);
  const remaining = stats ? stats.cap - stats.supply : undefined;
  const overCapacity =
    parsed !== undefined && remaining !== undefined && parsed > remaining;
  const canSubmit = isValidRecipient(recipient, cls) && parsed !== undefined && !overCapacity;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsed === undefined) return;
    await action.write({
      functionName: "mint",
      args: [recipient.trim() as Address, parsed],
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Crear monedas</h3>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <RecipientField
          cls={cls}
          value={recipient}
          onChange={(value) => {
            action.reset();
            setRecipient(value);
          }}
        />
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Cantidad
          <input
            value={amount}
            onChange={(event) => {
              action.reset();
              setAmount(event.target.value);
            }}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {remaining !== undefined && (
          <p className="text-xs opacity-60">Capacidad restante: {remaining.toString()}</p>
        )}
        {overCapacity && (
          <p className="text-xs text-red-500">La cantidad supera la capacidad restante.</p>
        )}
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Crear monedas")}
        </button>
        <ActionStatus {...action} successMessage="Monedas creadas." />
      </form>
    </section>
  );
}
