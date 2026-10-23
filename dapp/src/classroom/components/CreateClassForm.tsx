"use client";

import { useState } from "react";
import { parseEventLogs } from "viem";

import { classFactoryAbi } from "@/contracts/classFactory";
import { useContractAction } from "../hooks/useContractAction";
import { classFactory } from "../lib/contracts";
import { byteLength } from "../lib/labels";
import { parsePositiveNumber } from "../lib/numbers";
import { ActionStatus, submitLabel } from "./ActionStatus";

const MAX_NAME_BYTES = 32;
const MAX_SYMBOL_BYTES = 11;

/** Creates a class through the factory. Revert reasons surface as Spanish copy. */
export function CreateClassForm() {
  const action = useContractAction(classFactory);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [maxSupply, setMaxSupply] = useState("");

  const trimmedName = name.trim();
  const trimmedSymbol = symbol.trim();
  const parsedSupply = parsePositiveNumber(maxSupply);

  const nameValid = byteLength(trimmedName) >= 1 && byteLength(trimmedName) <= MAX_NAME_BYTES;
  const symbolValid =
    byteLength(trimmedSymbol) >= 1 && byteLength(trimmedSymbol) <= MAX_SYMBOL_BYTES;
  const canSubmit = code.trim().length > 0 && nameValid && symbolValid && parsedSupply !== undefined;

  const created = action.receipt
    ? parseEventLogs({
        abi: classFactoryAbi,
        logs: action.receipt.logs,
        eventName: "ClassCreated",
      })[0]?.args.cls
    : undefined;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit || parsedSupply === undefined) return;
    await action.write({
      functionName: "createClass",
      args: [code.trim(), trimmedName, trimmedSymbol, parsedSupply],
    });
  }

  function field(setter: (value: string) => void) {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      action.reset();
      setter(event.target.value);
    };
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-lg font-semibold">Crear una clase</h2>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Código de invitación
          <input
            value={code}
            onChange={field(setCode)}
            autoComplete="off"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Nombre de la clase
          <input
            value={name}
            onChange={field(setName)}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Símbolo de la moneda
          <input
            value={symbol}
            onChange={field(setSymbol)}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs opacity-80">
          Suministro máximo
          <input
            value={maxSupply}
            onChange={field(setMaxSupply)}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-sm"
          />
        </label>
        {name.length > 0 && !nameValid && (
          <p className="text-xs text-red-500">El nombre debe tener entre 1 y 32 caracteres.</p>
        )}
        {symbol.length > 0 && !symbolValid && (
          <p className="text-xs text-red-500">El símbolo debe tener entre 1 y 11 caracteres.</p>
        )}
        <button
          type="submit"
          disabled={!canSubmit || action.isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {submitLabel(action, "Crear clase")}
        </button>
        <ActionStatus {...action} successMessage="Clase creada." />
        {created && action.isConfirmed && (
          <p className="font-mono text-xs break-all opacity-70">{created}</p>
        )}
      </form>
    </section>
  );
}
