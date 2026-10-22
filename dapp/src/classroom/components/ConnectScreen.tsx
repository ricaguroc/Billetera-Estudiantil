"use client";

import { useSyncExternalStore } from "react";
import { useConnect } from "wagmi";

import { describeError } from "../lib/errors";

const subscribeNever = () => () => {};

/** True when a browser wallet injected itself. Server and first paint assume true. */
function useHasInjectedWallet(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => Boolean((window as { ethereum?: unknown }).ethereum),
    () => true,
  );
}

/**
 * MetaMask only: no password, no session. The connected account is the identity.
 */
export function ConnectScreen() {
  const { connectors, connect, isPending, error } = useConnect();
  const hasWallet = useHasInjectedWallet();

  const connector = connectors.find((candidate) => candidate.id === "injected");

  return (
    <section className="flex w-full max-w-md flex-col items-center gap-4 text-center">
      <h1 className="text-xl font-semibold">Consola docente</h1>
      <p className="text-sm opacity-70">
        Conecta tu billetera para administrar tus clases. No hay contraseña ni
        cuenta: tu dirección es tu identidad.
      </p>

      <button
        type="button"
        disabled={!connector || isPending}
        onClick={() => connector && connect({ connector })}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isPending ? "Esperando a la billetera…" : "Conectar MetaMask"}
      </button>

      {!hasWallet && (
        <p className="text-xs opacity-70">
          No se detectó ninguna billetera en este navegador. Instala la
          extensión MetaMask y recarga la página.
        </p>
      )}

      {error && (
        <p className="max-w-md text-sm break-words text-red-500">
          {describeError(error)}
        </p>
      )}
    </section>
  );
}
