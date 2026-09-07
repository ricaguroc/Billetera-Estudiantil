"use client";

import { useState } from "react";
import { useReadContract, useWaitForTransactionReceipt } from "wagmi";

import { classNameHash } from "@/lib/keystore";
import { useSession } from "@/lib/session";
import { type Class, token } from "@/lib/token";
import { useTeacherClasses } from "@/lib/useClasses";
import { useTokenWrite } from "@/lib/useTokenWrite";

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
  const teacherAddress = session?.account.address;
  const { classes, isLoading } = useTeacherClasses(teacherAddress);

  // What actually bounds a teacher now: CCL no longer has a per-class mint, it is
  // transferred out of this balance every time a participation is rewarded. `issued` on
  // each class below is only a record of what was ever put in, never a limit.
  const { data: balance, isLoading: isBalanceLoading } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: teacherAddress ? [teacherAddress] : undefined,
    query: { enabled: Boolean(teacherAddress), refetchInterval: 4000 },
  });

  const [name, setName] = useState("");
  const [initialSupply, setInitialSupply] = useState("100");
  const [code, setCode] = useState("");

  const { write, hash, isPending, error } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const parsedInitialSupply = Number(initialSupply);
  const isValid =
    name.trim().length > 0 &&
    code.trim().length > 0 &&
    Number.isInteger(parsedInitialSupply) &&
    parsedInitialSupply > 0;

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
        BigInt(parsedInitialSupply),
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

      <div className="rounded border p-3 text-center">
        <p className="text-2xl font-semibold tabular-nums">
          {isBalanceLoading ? "…" : (balance?.toString() ?? "0")}
        </p>
        <p className="text-xs opacity-70">
          CCL disponibles en tu cuenta para repartir
        </p>
      </div>

      {classes.length === 0 ? (
        <p className="text-sm opacity-70">
          {isLoading ? "Cargando…" : "Todavía no creaste ninguna clase."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {classes.map(({ id, classData }) => (
            <ClassRow
              key={id}
              id={id}
              classData={classData}
              isSelected={selectedClassId === id}
              onSelect={onSelect}
            />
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
          Suministro inicial de CCL
          <input
            value={initialSupply}
            onChange={(event) => setInitialSupply(event.target.value)}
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

/**
 * One class in the teacher's list, plus its own "issue more CCL" control.
 *
 * `fundClass` gets its own small form here rather than sharing the panel's write hook,
 * because several rows can sit on screen at once and each needs to track its own pending
 * transaction and its own amount field, independent of the others and of "Crear clase".
 */
function ClassRow({
  id,
  classData,
  isSelected,
  onSelect,
}: {
  id: number;
  classData: Class;
  isSelected: boolean;
  onSelect(classId: number): void;
}) {
  const [amount, setAmount] = useState("50");

  const { write, hash, isPending, error, reset } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const parsedAmount = Number(amount);
  const isValid = Number.isInteger(parsedAmount) && parsedAmount > 0;
  const isBusy = isPending || isConfirming;

  function handleFund(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    write({ functionName: "fundClass", args: [BigInt(id), BigInt(parsedAmount)] });
  }

  return (
    <li
      className={`flex flex-col gap-2 rounded border p-3 ${
        isSelected ? "border-blue-500" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{classData.name}</p>
          <p className="text-xs opacity-70">
            {classData.issued.toString()} CCL emitidos en total
            {!classData.open && " · cerrada"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onSelect(id)}
          className="shrink-0 rounded border px-3 py-1.5 text-sm"
        >
          {isSelected ? "Administrando" : "Administrar"}
        </button>
      </div>

      <form
        onSubmit={handleFund}
        className="flex flex-col gap-1.5 border-t pt-2 sm:flex-row sm:items-center sm:gap-2"
      >
        <input
          value={amount}
          onChange={(event) => {
            reset();
            setAmount(event.target.value);
          }}
          type="number"
          min={1}
          step={1}
          className="w-full rounded border px-2 py-1 text-xs sm:w-24"
        />
        <button
          type="submit"
          disabled={!isValid || isBusy}
          className="shrink-0 rounded border px-3 py-1.5 text-xs disabled:opacity-50"
        >
          {isPending ? "Firmando…" : isConfirming ? "Confirmando…" : "Emitir más CCL"}
        </button>
      </form>
      <p className="text-[11px] opacity-60">
        Esto crea CCL nuevo para esta clase — no es una transferencia desde otra cuenta.
      </p>

      {isSuccess && (
        <p className="text-xs text-green-600">CCL emitido a tu cuenta.</p>
      )}
      {error && (
        <p className="text-xs break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </li>
  );
}
