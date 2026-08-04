"use client";

import { useState } from "react";
import { useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { token } from "@/lib/token";

/** Teacher-only form for adding an item to the reward catalog. */
export function CreateRewardForm() {
  const [name, setName] = useState("");
  const [cost, setCost] = useState("5");
  const [stock, setStock] = useState("1");

  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const parsedCost = Number(cost);
  const parsedStock = Number(stock);
  const isValid =
    name.trim().length > 0 &&
    Number.isInteger(parsedCost) &&
    parsedCost > 0 &&
    Number.isInteger(parsedStock) &&
    parsedStock >= 0;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    writeContract({
      ...token,
      functionName: "createReward",
      args: [name.trim(), BigInt(parsedCost), BigInt(parsedStock)],
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-3 rounded border p-4"
    >
      <h2 className="text-sm font-medium">Add a reward</h2>

      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Reward name"
        className="rounded border px-3 py-2 text-sm"
      />

      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1 text-xs opacity-70">
          Cost in CCL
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
            min={0}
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
        {isPending
          ? "Confirm in your wallet…"
          : isConfirming
            ? "Mining…"
            : "Create reward"}
      </button>

      {isSuccess && <p className="text-sm text-green-600">Reward added to the catalog.</p>}
      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </form>
  );
}
