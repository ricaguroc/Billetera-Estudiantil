"use client";

import { useState } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { useTokenWrite } from "@/lib/useTokenWrite";

type Props = { classId: number };

/** Teacher-only form for adding an item to a class's reward catalog. */
export function CreateRewardForm({ classId }: Props) {
  const [name, setName] = useState("");
  const [cost, setCost] = useState("5");
  const [stock, setStock] = useState("1");

  const { write, hash, isPending, error } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const parsedCost = Number(cost);
  const parsedStock = Number(stock);
  const isValid =
    name.trim().length > 0 &&
    Number.isInteger(parsedCost) &&
    parsedCost > 0 &&
    Number.isInteger(parsedStock) &&
    parsedStock > 0;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    write({
      functionName: "createReward",
      args: [BigInt(classId), name.trim(), BigInt(parsedCost), BigInt(parsedStock)],
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-3 rounded border p-4"
    >
      <h2 className="text-sm font-medium">Agregar una recompensa</h2>

      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Nombre de la recompensa"
        className="rounded border px-3 py-2 text-sm"
      />

      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1 text-xs opacity-70">
          Costo en CCL
          <input
            value={cost}
            onChange={(event) => setCost(event.target.value)}
            type="number"
            min={1}
            step={1}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs opacity-70">
          Stock
          <input
            value={stock}
            onChange={(event) => setStock(event.target.value)}
            type="number"
            min={1}
            step={1}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
      </div>

      <button
        type="submit"
        disabled={!isValid || isPending || isConfirming}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isPending ? "Firmando…" : isConfirming ? "Confirmando…" : "Crear recompensa"}
      </button>

      {isSuccess && (
        <p className="text-sm text-green-600">Recompensa agregada al catálogo.</p>
      )}
      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </form>
  );
}
