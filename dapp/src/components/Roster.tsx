"use client";

import { useState } from "react";
import type { Address, Hex } from "viem";
import { useWaitForTransactionReceipt } from "wagmi";

import { nameHash } from "@/lib/keystore";
import { useRoster } from "@/lib/useRoster";
import { useTokenWrite } from "@/lib/useTokenWrite";

type Props = { classId: number };

/**
 * The teacher's view of who is on a class roster, with the release action.
 *
 * `releaseSeat` is the only recovery path for a forgotten password (see `keystore.ts`), so
 * the confirmation step here has to say plainly what it costs — the seat's current balance
 * stays stranded on the released account, unreachable by anyone — before the click, not
 * after it.
 */
export function Roster({ classId }: Props) {
  const { students, total, isLoading } = useRoster(classId);
  const [confirming, setConfirming] = useState<Address | null>(null);

  const { write, hash, isPending, error, pendingArgs, reset } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const pendingNameHash =
    isPending || isConfirming ? (pendingArgs?.[1] as Hex | undefined) : undefined;

  function handleRelease(name: string) {
    write({ functionName: "releaseSeat", args: [BigInt(classId), nameHash(name)] });
    setConfirming(null);
  }

  if (total === 0) {
    return (
      <p className="text-sm opacity-70">
        {isLoading ? "Cargando la lista…" : "Todavía nadie se anotó en esta clase."}
      </p>
    );
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-sm font-medium">Estudiantes anotados</h2>

      <ul className="flex flex-col gap-2">
        {students.map((student) => {
          const isBusy = pendingNameHash === nameHash(student.name);

          return (
            <li
              key={student.account}
              className="flex items-center justify-between gap-3 rounded border p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{student.name}</p>
                <p className="truncate font-mono text-xs opacity-50">
                  {student.account}
                </p>
              </div>

              {confirming === student.account ? (
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <p className="max-w-[10rem] text-right text-xs text-red-500">
                    Se pierde el saldo actual de {student.name}. Para reponerlo hay
                    que volver a otorgarle los puntos a la cuenta nueva.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleRelease(student.name)}
                      disabled={isBusy}
                      className="rounded border border-red-500 px-3 py-1.5 text-xs text-red-500 disabled:opacity-40"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      className="rounded border px-3 py-1.5 text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    setConfirming(student.account);
                  }}
                  disabled={isBusy}
                  className="shrink-0 rounded border px-3 py-1.5 text-sm disabled:opacity-40"
                >
                  Liberar nombre
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </section>
  );
}
