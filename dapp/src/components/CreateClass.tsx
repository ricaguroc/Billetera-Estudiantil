"use client";

import { useEffect } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { classNameHash } from "@/lib/keystore";
import { useSession } from "@/lib/session";
import { useTokenWrite } from "@/lib/useTokenWrite";

/**
 * Opens a brand new teacher's first class on chain.
 *
 * The counterpart to `JoinClass`. A teacher who just filled in the create form has a key
 * and a staged class in their session but nothing on chain yet: this fires the single
 * `createClass` transaction that both registers them as a teacher and opens the class,
 * signed by the key they just generated. It runs on its own, like `JoinClass`, because
 * every decision has already been made and gas is free.
 *
 * `createClass` carries the teacher's keystore so they can sign in again anywhere, plus
 * the invite code, which the contract checks a second time — the session already verified
 * it, so a revert here means the code was disabled in the meantime.
 */
export function CreateClass() {
  const { session, clearPendingClass, clearPendingKeystore } = useSession();
  const { write, hash, isPending, error } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess: isConfirmed } =
    useWaitForTransactionReceipt({ hash });

  const pending = session?.pendingClass;
  const blob = session?.pendingKeystore;
  const nameHash = session?.nameHash;
  const teacherName = session?.displayName;

  useEffect(() => {
    if (!pending || !blob || !nameHash || !teacherName) return;
    write({
      functionName: "createClass",
      args: [
        pending.name,
        BigInt(pending.initialSupply),
        pending.code,
        classNameHash(pending.name),
        nameHash,
        teacherName,
        blob,
      ],
    });
    // Keyed on the staged class name alone: `write` is recreated whenever the wallet client
    // changes, and depending on it would submit the class a second time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.name]);

  useEffect(() => {
    if (isConfirmed) {
      clearPendingClass();
      clearPendingKeystore();
    }
  }, [isConfirmed, clearPendingClass, clearPendingKeystore]);

  return (
    <section className="flex flex-col items-center gap-2 text-center">
      <p className="text-sm">
        {isPending || isConfirming
          ? "Abriendo tu clase…"
          : "Preparando tu clase…"}
      </p>
      <p className="text-xs opacity-60">{pending?.name}</p>

      {error && (
        <p className="max-w-md text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </section>
  );
}
