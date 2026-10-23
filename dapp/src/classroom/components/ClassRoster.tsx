"use client";

import { useState } from "react";
import { isAddress, zeroAddress, type Address } from "viem";

import { useContractAction } from "../hooks/useContractAction";
import { classToken } from "../lib/contracts";
import { isValidLabel, normalizeLabel } from "../lib/labels";
import { shortAddress } from "../lib/format";
import { useClassRoster } from "../lib/useClassRoster";
import { ActionStatus, submitLabel } from "./ActionStatus";

const PAGE = 25;

type Props = { cls: Address; isOwner: boolean };

/** Roster of labels and wallets. Owners can add, relink and unlink; labels never hold names. */
export function ClassRoster({ cls, isOwner }: Props) {
  const { data: roster, isLoading, error } = useClassRoster(cls);
  const action = useContractAction(classToken(cls));

  const [label, setLabel] = useState("");
  const [wallet, setWallet] = useState("");
  const [shown, setShown] = useState(PAGE);

  const normalized = normalizeLabel(label);
  const trimmedWallet = wallet.trim();
  const walletValid = isAddress(trimmedWallet, { strict: true });
  const labelValid = isValidLabel(normalized);

  const linkedElsewhere =
    walletValid &&
    (roster ?? []).find(
      (entry) =>
        entry.wallet.toLowerCase() === trimmedWallet.toLowerCase() &&
        entry.label !== normalized,
    );
  const canSubmit = labelValid && walletValid && !linkedElsewhere;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    await action.write({
      functionName: "setStudent",
      args: [normalized, trimmedWallet as Address],
    });
  }

  async function handleUnlink(entryLabel: string) {
    await action.write({ functionName: "setStudent", args: [entryLabel, zeroAddress] });
  }

  const entries = roster ?? [];

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <h3 className="text-sm font-medium">Alumnos ({entries.length})</h3>
      <p className="text-xs opacity-60">
        Solo se guardan apodos, nunca nombres reales. Se escriben en minúsculas y sin espacios
        al inicio o al final.
      </p>

      {isLoading && <p className="text-sm opacity-70">Cargando alumnos…</p>}
      {error && <p className="text-sm text-red-500">No se pudo leer la lista de alumnos.</p>}
      {!isLoading && !error && entries.length === 0 && (
        <p className="text-sm opacity-70">Todavía no hay alumnos en la lista.</p>
      )}

      <ul className="flex flex-col gap-1 text-sm">
        {entries.slice(0, shown).map((entry) => (
          <li key={entry.label} className="flex items-center justify-between gap-2">
            <span className="font-medium">{entry.label}</span>
            <span className="flex items-center gap-2">
              <span className="font-mono text-xs opacity-60">
                {entry.wallet === zeroAddress ? "sin billetera" : shortAddress(entry.wallet)}
              </span>
              {isOwner && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      action.reset();
                      setLabel(entry.label);
                      setWallet("");
                    }}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Revincular
                  </button>
                  {entry.wallet !== zeroAddress && (
                    <button
                      type="button"
                      disabled={action.isBusy}
                      onClick={() => handleUnlink(entry.label)}
                      className="rounded border px-2 py-1 text-xs disabled:opacity-50"
                    >
                      Desvincular
                    </button>
                  )}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>

      {entries.length > shown && (
        <button
          type="button"
          onClick={() => setShown((current) => current + PAGE)}
          className="self-start rounded border px-3 py-1.5 text-xs"
        >
          Mostrar más
        </button>
      )}

      {isOwner && (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 border-t pt-3">
          <label className="flex flex-col gap-1 text-xs opacity-80">
            Apodo del alumno
            <input
              value={label}
              onChange={(event) => {
                action.reset();
                setLabel(event.target.value);
              }}
              autoComplete="off"
              className="rounded border px-3 py-2 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs opacity-80">
            Billetera
            <input
              value={wallet}
              onChange={(event) => {
                action.reset();
                setWallet(event.target.value);
              }}
              placeholder="0x…"
              autoComplete="off"
              spellCheck={false}
              className="rounded border px-3 py-2 font-mono text-sm"
            />
          </label>
          {label.length > 0 && !labelValid && (
            <p className="text-xs text-red-500">
              El apodo debe tener entre 1 y 32 caracteres.
            </p>
          )}
          {trimmedWallet.length > 0 && !walletValid && (
            <p className="text-xs text-red-500">La dirección no es válida.</p>
          )}
          {linkedElsewhere && (
            <p className="text-xs text-red-500">
              Esa billetera ya está vinculada a «{linkedElsewhere.label}».
            </p>
          )}
          <button
            type="submit"
            disabled={!canSubmit || action.isBusy}
            className="rounded border px-4 py-2 text-sm disabled:opacity-50"
          >
            {submitLabel(action, "Guardar alumno")}
          </button>
          <ActionStatus {...action} successMessage="Lista de alumnos actualizada." />
        </form>
      )}
    </section>
  );
}
