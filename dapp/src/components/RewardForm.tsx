"use client";

import { useState } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { useRoster } from "@/lib/useRoster";
import { useTokenWrite } from "@/lib/useTokenWrite";

type Props = { classId: number };

/**
 * Teacher-only form for rewarding a class participation.
 *
 * Rendering this is not a security measure: `rewardParticipation` is `onlyOwner`, so the
 * contract rejects anyone else regardless of what the UI shows. Hiding it is a usability
 * choice, not a guarantee.
 *
 * The teacher picks a name rather than an address. A student's address comes from a
 * randomly generated key, so it is a meaningless string nobody could match to a face —
 * which is exactly why the contract keeps a roster.
 */
export function RewardForm({ classId }: Props) {
  const { students, total, isLoading } = useRoster(classId);

  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState("1");

  const { write, hash, isPending, error, reset } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({
    hash,
  });

  const parsedAmount = Number(amount);
  const isValid =
    selected.length > 0 && Number.isInteger(parsedAmount) && parsedAmount > 0;

  // Three distinct states, and conflating them is the classic dApp bug: the transaction is
  // being submitted, the network is mining, or the change is final on chain.
  const isBusy = isPending || isConfirming;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    write({
      functionName: "rewardParticipation",
      // CCL has 0 decimals, so the amount needs no scaling — it is a whole participation.
      args: [BigInt(classId), selected as `0x${string}`, BigInt(parsedAmount)],
    });
  }

  if (total === 0) {
    return (
      <p className="text-sm opacity-70">
        {isLoading
          ? "Cargando la lista de estudiantes…"
          : "Todavía nadie se anotó. Compartí el código QR de la clase."}
      </p>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-3 rounded border p-4"
    >
      <h2 className="text-sm font-medium">Otorgar una participación</h2>

      <select
        value={selected}
        onChange={(event) => {
          setSelected(event.target.value);
          reset();
        }}
        className="rounded border px-3 py-2 text-sm"
      >
        <option value="">Elegir un estudiante…</option>
        {students.map((student) => (
          <option key={student.account} value={student.account}>
            {student.name}
          </option>
        ))}
      </select>

      <input
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        type="number"
        min={1}
        step={1}
        className="rounded border px-3 py-2 text-sm"
      />

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isPending ? "Firmando…" : isConfirming ? "Confirmando…" : "Otorgar"}
      </button>

      {isSuccess && (
        <p className="text-sm text-green-600">
          Otorgado. El saldo ya está en la cadena.
        </p>
      )}
      {error && (
        <p className="text-sm break-words text-red-500">
          {/* Chain errors are verbose; the first line carries the actual reason. */}
          {error.message.split("\n")[0]}
        </p>
      )}
    </form>
  );
}
