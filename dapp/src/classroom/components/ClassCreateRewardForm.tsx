"use client";

import { useState } from "react";
import type { Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { MAX_REWARD_NAME_BYTES, byteLength } from "../lib/labels";
import {
  MAX_UINT128,
  MAX_UINT32,
  parsePositiveNumber,
  parseWholeNumber,
} from "../lib/numbers";
import { ActionStatus, submitLabel } from "./ActionStatus";

/** Owner-only: adds a reward to the catalog with a price and an initial stock. */
export function ClassCreateRewardForm({ cls }: { cls: Address }) {
  const action = useContractAction(classToken(cls));

  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("");

  const trimmedName = name.trim();
  const nameBytes = byteLength(trimmedName);
  const nameValid = nameBytes >= 1 && nameBytes <= MAX_REWARD_NAME_BYTES;
  const parsedPrice = parsePositiveNumber(price);
  const priceValid = parsedPrice !== undefined && parsedPrice <= MAX_UINT128;
  const parsedStock = parseWholeNumber(stock);
  const stockValid = parsedStock !== undefined && parsedStock <= MAX_UINT32;
  const canSubmit = nameValid && priceValid && stockValid;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsedPrice === undefined || parsedStock === undefined) return;
    const sent = await action.write({
      functionName: "createReward",
      args: [trimmedName, parsedPrice, Number(parsedStock)],
    });
    if (sent) {
      setName("");
      setPrice("");
      setStock("");
    }
  }

  function field(setter: (value: string) => void) {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      action.reset();
      setter(event.target.value);
    };
  }

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Nuevo premio</h3>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Nombre
          <input
            value={name}
            onChange={field(setName)}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Precio en monedas
          <input
            value={price}
            onChange={field(setPrice)}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Existencias iniciales
          <input
            value={stock}
            onChange={field(setStock)}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {name.length > 0 && !nameValid && (
          <p className="text-xs text-red-500">
            El nombre debe tener entre 1 y {MAX_REWARD_NAME_BYTES} bytes (los acentos y
            símbolos ocupan más de uno).
          </p>
        )}
        <p className="text-xs opacity-60">
          Las existencias solo se cambian después sumando unidades; no se pueden sobrescribir.
        </p>
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Crear premio")}
        </button>
        <ActionStatus {...action} successMessage="Premio creado." />
      </form>
    </section>
  );
}
