"use client";

import { useState } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { classNameHash } from "@/lib/keystore";
import { useSession } from "@/lib/session";
import { useTokenWrite } from "@/lib/useTokenWrite";
import { useTeacherClasses } from "@/lib/useClasses";

type Props = {
  selectedClassId: number | null;
  onSelect(classId: number): void;
};

/**
 * Every class on this deployment, plus the form that opens a new one.
 *
 * A single contract now hosts every class the teacher runs, so this is the entry point
 * that used to not exist: pick which one to administer, and everything below — roster,
 * rewards, redemptions, the class QR code — scopes itself to that choice.
 */
export function TeacherClasses({ selectedClassId, onSelect }: Props) {
  const { session } = useSession();
  const { classes, isLoading } = useTeacherClasses(session?.account.address);

  const [name, setName] = useState("");
  const [cap, setCap] = useState("100");
  const [code, setCode] = useState("");

  const { write, hash, isPending, error } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const parsedCap = Number(cap);
  const isValid =
    name.trim().length > 0 &&
    code.trim().length > 0 &&
    Number.isInteger(parsedCap) &&
    parsedCap > 0;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid || !session?.nameHash) return;

    // The teacher is already registered, so their keystore stays as it is: the contract
    // ignores an empty blob once a name is on chain. The invite code is still required —
    // opening any class needs one, even for a teacher who already runs others.
    write({
      functionName: "createClass",
      args: [
        name.trim(),
        BigInt(parsedCap),
        code.trim(),
        classNameHash(name.trim()),
        session.nameHash,
        session.displayName,
        "0x",
      ],
    });
    setName("");
    setCode("");
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-sm font-medium">Clases</h2>

      {classes.length === 0 ? (
        <p className="text-sm opacity-70">
          {isLoading ? "Cargando…" : "Todavía no creaste ninguna clase."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {classes.map(({ id, classData }) => (
            <li
              key={id}
              className={`flex items-center justify-between gap-3 rounded border p-3 ${
                selectedClassId === id ? "border-blue-500" : ""
              }`}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{classData.name}</p>
                <p className="text-xs opacity-70">
                  {classData.minted.toString()} / {classData.cap.toString()} CCL
                  {!classData.open && " · cerrada"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onSelect(id)}
                className="shrink-0 rounded border px-3 py-1.5 text-sm"
              >
                {selectedClassId === id ? "Administrando" : "Administrar"}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-3 border-t pt-3">
        <p className="text-xs font-medium opacity-70">Crear clase</p>

        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Nombre de la clase"
          className="rounded border px-3 py-2 text-sm"
        />

        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="Código del colegio"
          className="rounded border px-3 py-2 text-sm"
        />

        <label className="flex flex-col gap-1 text-xs opacity-70">
          Cupo de participaciones
          <input
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            type="number"
            min={1}
            step={1}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>

        <button
          type="submit"
          disabled={!isValid || isPending || isConfirming}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {isPending ? "Firmando…" : isConfirming ? "Confirmando…" : "Crear clase"}
        </button>

        {error && (
          <p className="text-sm break-words text-red-500">
            {error.message.split("\n")[0]}
          </p>
        )}
      </form>
    </section>
  );
}
