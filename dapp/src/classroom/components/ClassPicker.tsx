"use client";

import type { Address } from "viem";

import { describeError } from "../lib/errors";
import { shortAddress } from "../lib/format";
import { useClassList, type ClassInfo } from "../lib/useClassList";

type Props = {
  account: Address;
  selected: Address | undefined;
  onSelect: (cls: ClassInfo) => void;
};

/** Lists the classes the connected account created (`classesOf`). */
export function ClassPicker({ account, selected, onSelect }: Props) {
  const { data: classes, isLoading, error } = useClassList(account);

  if (isLoading) return <p className="text-sm opacity-70">Cargando tus clases…</p>;

  if (error) {
    return (
      <p className="max-w-md text-sm break-words text-red-500">
        No se pudieron leer tus clases. {describeError(error)}
      </p>
    );
  }

  if (!classes || classes.length === 0) {
    return (
      <section className="flex w-full max-w-md flex-col gap-1 rounded border p-4">
        <h2 className="text-lg font-semibold">Aún no tienes clases</h2>
        <p className="text-sm opacity-70">
          Esta cuenta todavía no creó ninguna clase. Cuando crees una, aparecerá aquí.
        </p>
      </section>
    );
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3">
      <h2 className="text-lg font-semibold">Tus clases</h2>
      <ul className="flex flex-col gap-2">
        {classes.map((info) => {
          const isSelected = info.cls === selected;
          return (
            <li key={info.cls}>
              <button
                type="button"
                onClick={() => onSelect(info)}
                aria-pressed={isSelected}
                className={`flex w-full items-center justify-between gap-3 rounded border px-3 py-2 text-left text-sm ${
                  isSelected ? "border-current font-semibold" : ""
                }`}
              >
                <span>
                  {info.name} <span className="opacity-60">({info.symbol})</span>
                </span>
                <span className="font-mono text-xs opacity-60">
                  {shortAddress(info.cls)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
