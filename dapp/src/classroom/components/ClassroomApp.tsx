"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useAccount, useDisconnect } from "wagmi";

import { classroomChainConfig } from "../lib/chain";
import { shortAddress } from "../lib/format";
import { useIsClassOwner, type ClassInfo } from "../lib/useClassList";
import { ClassDashboard } from "./ClassDashboard";
import { ClassPicker } from "./ClassPicker";
import { ConnectScreen } from "./ConnectScreen";
import { CreateClassForm } from "./CreateClassForm";
import { WrongNetwork } from "./WrongNetwork";

function ClassBrowser({ account }: { account: Address }) {
  const [selected, setSelected] = useState<ClassInfo | undefined>(undefined);
  const { isOwner } = useIsClassOwner(selected?.cls, account);

  return (
    <div className="flex w-full max-w-3xl flex-col items-center gap-6">
      <CreateClassForm />
      <ClassPicker account={account} selected={selected?.cls} onSelect={setSelected} />

      {selected && (
        <>
          <section className="flex w-full max-w-md flex-col gap-1 rounded border p-4 text-sm">
            <h2 className="text-lg font-semibold">{selected.name}</h2>
            <p className="font-mono text-xs break-all opacity-60">{selected.cls}</p>
            {isOwner === true && <p>Eres el propietario de esta clase.</p>}
            {isOwner === false && (
              <p className="opacity-70">
                Solo lectura: esta cuenta no es la propietaria de la clase.
              </p>
            )}
          </section>
          <ClassDashboard
            key={selected.cls}
            cls={selected.cls}
            account={account}
            isOwner={isOwner}
          />
        </>
      )}
    </div>
  );
}

/** Shell of the teacher console: connect, network check, then the class picker. */
export function ClassroomApp() {
  const { address, chainId, status } = useAccount();
  const { disconnect } = useDisconnect();

  let body;
  if (status === "connecting" || status === "reconnecting") {
    body = <p className="text-sm opacity-70">Conectando con tu billetera…</p>;
  } else if (!address) {
    body = <ConnectScreen />;
  } else if (chainId !== classroomChainConfig.id) {
    body = <WrongNetwork />;
  } else {
    // Keyed on the account: switching accounts in the wallet remounts the body, so a class
    // selected under the previous account never lingers.
    body = <ClassBrowser key={address} account={address} />;
  }

  return (
    <main className="flex flex-1 flex-col items-center gap-6 p-6">
      {address && (
        <header className="flex w-full max-w-md items-center justify-between text-xs">
          <span className="font-mono opacity-70">{shortAddress(address)}</span>
          <button
            type="button"
            onClick={() => disconnect()}
            className="rounded border px-3 py-1.5"
          >
            Desconectar
          </button>
        </header>
      )}
      {body}
    </main>
  );
}
