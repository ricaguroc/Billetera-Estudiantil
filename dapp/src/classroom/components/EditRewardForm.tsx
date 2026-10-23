"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { MAX_REWARD_NAME_BYTES, byteLength } from "../lib/labels";
import { MAX_UINT128, parsePositiveNumber } from "../lib/numbers";
import type { ClassReward } from "../lib/useClassCatalog";
import { ActionStatus, submitLabel } from "./ActionStatus";

type Props = { cls: Address; reward: ClassReward };

/** Owner-only: edits a reward's name, price and active flag. Stock is never touched here. */
export function EditRewardForm({ cls, reward }: Props) {
  const action = useContractAction(classToken(cls));
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(reward.rewardName);
  const [price, setPrice] = useState(reward.price.toString());
  const [active, setActive] = useState(reward.active);

  const trimmedName = name.trim();
  const nameBytes = byteLength(trimmedName);
  const nameValid = nameBytes >= 1 && nameBytes <= MAX_REWARD_NAME_BYTES;
  const parsedPrice = parsePositiveNumber(price);
  const priceValid = parsedPrice !== undefined && parsedPrice <= MAX_UINT128;
  const unchanged =
    trimmedName === reward.rewardName &&
    parsedPrice === BigInt(reward.price) &&
    active === reward.active;
  const canSubmit = nameValid && priceValid && !unchanged && !action.isConfirmed;

  function openForm() {
    setName(reward.rewardName);
    setPrice(reward.price.toString());
    setActive(reward.active);
    action.reset();
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsedPrice === undefined) return;
    await action.write({
      functionName: "updateReward",
      args: [reward.id, trimmedName, parsedPrice, active],
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={openForm}
        className="self-start rounded border px-2 py-1 text-xs"
      >
        Editar premio
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2 rounded border p-3">
      <label className="flex flex-col gap-1 text-xs opacity-80">
        Nombre
        <input
          value={name}
          onChange={(event) => {
            action.reset();
            setName(event.target.value);
          }}
          className="rounded border px-2 py-1 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs opacity-80">
        Precio en monedas
        <input
          value={price}
          onChange={(event) => {
            action.reset();
            setPrice(event.target.value);
          }}
          inputMode="numeric"
          className="rounded border px-2 py-1 text-sm"
        />
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={active}
          onChange={(event) => {
            action.reset();
            setActive(event.target.checked);
          }}
        />
        Premio activo
      </label>
      {!nameValid && (
        <p className="text-xs text-red-500">
          El nombre debe tener entre 1 y {MAX_REWARD_NAME_BYTES} bytes (los acentos y
          símbolos ocupan más de uno).
        </p>
      )}
      {!priceValid && (
        <p className="text-xs text-red-500">El precio debe ser un número entero mayor que 0.</p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          {submitLabel(action, "Guardar cambios")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={action.isBusy}
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          Cerrar
        </button>
      </div>
      <ActionStatus {...action} successMessage="Premio actualizado." />
    </form>
  );
}
