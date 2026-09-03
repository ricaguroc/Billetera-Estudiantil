"use client";

import { useState } from "react";
import { useWaitForTransactionReceipt } from "wagmi";

import { isAcceptablePassword, MIN_PASSWORD_LENGTH } from "@/lib/keystore";
import { useSession } from "@/lib/session";
import { useTokenWrite } from "@/lib/useTokenWrite";

/**
 * Lets a signed-in student re-encrypt their key under a new password.
 *
 * The account and its balance never move — only the box the key sits in changes. That is
 * the entire reason the key is generated at random rather than derived from the password
 * (see `keystore.ts`): a derived key would have to change along with the password, taking
 * the account with it.
 */
export function ChangePasswordForm() {
  const { session, changePassword } = useSession();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isEncrypting, setIsEncrypting] = useState(false);
  const [encryptError, setEncryptError] = useState<string | null>(null);

  const { write, hash, isPending, error, reset } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;
  const isValid = isAcceptablePassword(newPassword) && passwordsMatch;
  const isBusy = isEncrypting || isPending || isConfirming;

  // Clears the previous write's hash, same as the student picker in `RewardForm` does on
  // change — otherwise a stale "actualizada" would keep showing while a second password is
  // being typed, since `isSuccess` stays true until the hash it is watching changes.
  function handleFieldChange(setter: (value: string) => void) {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      reset();
      setter(event.target.value);
    };
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid || !session || session.classId === null || session.nameHash === null) {
      return;
    }

    setIsEncrypting(true);
    setEncryptError(null);
    try {
      const blob = await changePassword(newPassword);
      write({
        functionName: "updateKeystore",
        args: [BigInt(session.classId), session.nameHash, blob],
      });
    } catch (cause) {
      setEncryptError((cause as Error).message);
    } finally {
      setIsEncrypting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-3 rounded border p-4"
    >
      <h2 className="text-sm font-medium">Cambiar contraseña</h2>
      <p className="text-xs opacity-60">
        La cuenta y el saldo no cambian: solo cambia la contraseña que la
        protege. No hay forma de recuperarla si la olvidás — la única salida es
        pedirle al/a la docente que libere tu nombre y te vuelva a otorgar los
        puntos.
      </p>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Contraseña nueva
        <input
          value={newPassword}
          onChange={handleFieldChange(setNewPassword)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-sm"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Repetir contraseña nueva
        <input
          value={confirmPassword}
          onChange={handleFieldChange(setConfirmPassword)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-sm"
        />
      </label>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isEncrypting
          ? "Cifrando…"
          : isPending
            ? "Firmando…"
            : isConfirming
              ? "Confirmando…"
              : "Cambiar contraseña"}
      </button>

      {newPassword.length > 0 && !isAcceptablePassword(newPassword) && (
        <p className="text-xs opacity-60">
          Debe tener al menos {MIN_PASSWORD_LENGTH} caracteres.
        </p>
      )}
      {confirmPassword.length > 0 && !passwordsMatch && (
        <p className="text-xs opacity-60">Las contraseñas no coinciden.</p>
      )}

      {isSuccess && (
        <p className="text-sm text-green-600">Contraseña actualizada.</p>
      )}
      {encryptError && (
        <p className="text-sm break-words text-red-500">{encryptError}</p>
      )}
      {error && (
        <p className="text-sm break-words text-red-500">
          {error.message.split("\n")[0]}
        </p>
      )}
    </form>
  );
}
