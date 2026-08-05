"use client";

import { useEffect } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { useSession } from "@/lib/session";
import { useTokenWrite } from "@/lib/useTokenWrite";

/**
 * Puts the student's name on chain the first time they sign in.
 *
 * Fires on its own rather than behind a button. The whole point of deriving a key from a
 * name was that a student does nothing but type it, and asking them to approve a step they
 * cannot meaningfully evaluate would put the friction straight back. It is free — the gas
 * price on this network is zero — and it grants nothing, so there is no decision to make.
 */
export function JoinClass() {
  const { session } = useSession();
  const { write, hash, isPending, error } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });

  const name = session?.displayName;

  useEffect(() => {
    if (!name) return;
    write({ functionName: "register", args: [name] });
    // Deliberately keyed on the name alone: `write` is recreated whenever the wallet
    // client changes, and depending on it would fire a second registration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  return (
    <section className="flex flex-col items-center gap-2 text-center">
      <p className="text-sm">
        {isPending || isConfirming
          ? "Joining the class…"
          : "Setting up your account…"}
      </p>
      <p className="text-xs opacity-60">{name}</p>

      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </section>
  );
}
