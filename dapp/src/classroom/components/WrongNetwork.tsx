"use client";

import { useSwitchChain } from "wagmi";

import {
  NATIVE_SYMBOL,
  classroomChainConfig,
} from "../lib/chain";
import { registeredChainId } from "../lib/ClassroomWagmiProvider";
import { describeError } from "../lib/errors";

/**
 * Shown when the wallet is on another network. "Cambiar de red" asks the wallet to switch
 * and, if it does not know the chain yet, to add it (`wallet_addEthereumChain`) using the
 * env-driven chain definition. The values are also printed so the network can be entered
 * by hand if the wallet refuses.
 */
export function WrongNetwork() {
  const { switchChain, isPending, error } = useSwitchChain();

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-lg font-semibold">Red incorrecta</h2>
      <p className="text-sm opacity-70">
        Tu billetera está conectada a otra red. Cambia a {classroomChainConfig.name}{" "}
        para continuar.
      </p>

      <button
        type="button"
        disabled={isPending}
        onClick={() => switchChain({ chainId: registeredChainId() })}
        className="self-start rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isPending ? "Esperando a la billetera…" : "Cambiar de red"}
      </button>

      {error && (
        <p className="text-sm break-words text-red-500">{describeError(error)}</p>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs">
        <dt className="opacity-60">Nombre</dt>
        <dd>{classroomChainConfig.name}</dd>
        <dt className="opacity-60">URL de RPC</dt>
        <dd className="font-mono break-all">{classroomChainConfig.walletRpcUrl}</dd>
        <dt className="opacity-60">ID de cadena</dt>
        <dd className="font-mono">{classroomChainConfig.id}</dd>
        <dt className="opacity-60">Símbolo</dt>
        <dd>{NATIVE_SYMBOL}</dd>
      </dl>
    </section>
  );
}
