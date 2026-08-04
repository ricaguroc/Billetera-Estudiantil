"use client";

import { useState } from "react";
import { isAddress } from "viem";
import { useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { token } from "@/lib/token";

/**
 * Teacher-only form for rewarding a class participation.
 *
 * Rendering this is not a security measure: `rewardParticipation` is `onlyOwner`, so
 * the contract rejects anyone else regardless of what the UI shows. Hiding it is a
 * usability choice, not a guarantee.
 */
export function RewardForm() {
  const [student, setStudent] = useState("");
  const [amount, setAmount] = useState("1");

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const parsedAmount = Number(amount);
  const isValid =
    isAddress(student) && Number.isInteger(parsedAmount) && parsedAmount > 0;

  // Three distinct states, and conflating them is the classic dApp bug: the wallet is
  // waiting for a signature, the network is mining, or the change is final on chain.
  const isBusy = isPending || isConfirming;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    writeContract({
      ...token,
      functionName: "rewardParticipation",
      // CCL has 0 decimals, so the amount needs no scaling — it is a whole participation.
      args: [student as `0x${string}`, BigInt(parsedAmount)],
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-3 rounded border p-4"
    >
      <h2 className="text-sm font-medium">Reward a participation</h2>

      <input
        value={student}
        onChange={(event) => {
          setStudent(event.target.value);
          reset();
        }}
        placeholder="Student address (0x…)"
        className="rounded border px-3 py-2 font-mono text-sm"
      />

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
        {isPending
          ? "Confirm in your wallet…"
          : isConfirming
            ? "Mining…"
            : "Reward"}
      </button>

      {isSuccess && (
        <p className="text-sm text-green-600">Rewarded. The balance is now on chain.</p>
      )}
      {error && (
        <p className="text-sm break-words text-red-500">
          {/* Wallet errors are verbose; the first line carries the actual reason. */}
          {error.message.split("\n")[0]}
        </p>
      )}
    </form>
  );
}
