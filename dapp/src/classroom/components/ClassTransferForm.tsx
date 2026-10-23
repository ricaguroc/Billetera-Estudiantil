"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { parsePositiveNumber } from "../lib/numbers";
import { LIST_POLL_MS } from "../lib/polling";
import { ActionStatus, submitLabel } from "./ActionStatus";
import { RecipientField, isValidRecipient } from "./RecipientField";

/** Owner-only: sends CCL from the teacher's own wallet to a student. */
export function ClassTransferForm({ cls, account }: { cls: Address; account: Address }) {
  const { data: balance } = useReadContract({
    ...classToken(cls),
    functionName: "balanceOf",
    args: [account],
    query: { refetchInterval: LIST_POLL_MS },
  });
  const action = useContractAction(classToken(cls));

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");

  const parsed = parsePositiveNumber(amount);
  const cannotAfford = parsed !== undefined && balance !== undefined && parsed > balance;
  const canSubmit = isValidRecipient(recipient, cls) && parsed !== undefined && !cannotAfford;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsed === undefined) return;
    await action.write({
      functionName: "transfer",
      args: [recipient.trim() as Address, parsed],
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Enviar monedas a un alumno</h3>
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
        {balance !== undefined && (
          <p className="text-xs opacity-60">Tu saldo: {balance.toString()}</p>
        )}
        {cannotAfford && <p className="text-xs text-red-500">El saldo no alcanza.</p>}
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Enviar")}
        </button>
        <ActionStatus {...action} successMessage="Envío confirmado." />
      </form>
    </section>
  );
}
