"use client";

import { useEffect, useState } from "react";
import {
  useConnect,
  useConnection,
  useDisconnect,
  useReadContract,
  useSwitchChain,
} from "wagmi";
import { hardhat } from "wagmi/chains";

import { CreateRewardForm } from "@/components/CreateRewardForm";
import { RewardCatalog } from "@/components/RewardCatalog";
import { RewardForm } from "@/components/RewardForm";
import { token } from "@/lib/token";

/**
 * Whether the browser exposes an injected wallet at all.
 *
 * Checked in an effect rather than during render: the server has no `window`, so
 * reading it while rendering would produce a hydration mismatch. `null` means the
 * check has not run yet.
 */
function useHasInjectedWallet() {
  const [hasWallet, setHasWallet] = useState<boolean | null>(null);

  useEffect(() => {
    setHasWallet("ethereum" in window);
  }, []);

  return hasWallet;
}

export default function Home() {
  const { address, status, chainId } = useConnection();
  const { connectors, connect, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const hasInjectedWallet = useHasInjectedWallet();

  const isConnected = status === "connected";
  const isWrongNetwork = isConnected && chainId !== hardhat.id;

  // Reads go straight to the node over HTTP, so they work with no wallet connected.
  const { data: symbol } = useReadContract({ ...token, functionName: "symbol" });
  const { data: cap } = useReadContract({ ...token, functionName: "cap" });
  const { data: owner } = useReadContract({ ...token, functionName: "owner" });

  const { data: balance, isLoading: isBalanceLoading } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    // `useReadContract` reads once and caches. Polling is what makes a balance changed
    // from outside the app show up without a reload.
    query: { enabled: Boolean(address), refetchInterval: 2000 },
  });

  const isTeacher =
    Boolean(address) && owner?.toLowerCase() === address?.toLowerCase();

  return (
    <main className="flex flex-1 flex-col items-center gap-8 p-8">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Supply cap: {cap?.toString() ?? "…"} {symbol ?? "CCL"}
        </p>
      </header>

      {hasInjectedWallet === false && (
        <section className="max-w-sm text-center text-sm">
          <p className="mb-2 font-medium">No wallet extension detected.</p>
          <p className="opacity-70">
            A wallet is only needed to send transactions. Install{" "}
            <a
              className="underline"
              href="https://metamask.io/download/"
              target="_blank"
              rel="noreferrer"
            >
              MetaMask
            </a>{" "}
            and reload this page.
          </p>
        </section>
      )}

      {hasInjectedWallet === true && !isConnected && (
        <section className="flex flex-col items-center gap-3">
          {connectors.map((connector) => (
            <button
              key={connector.uid}
              type="button"
              onClick={() => connect({ connector })}
              disabled={isConnecting}
              className="rounded border px-4 py-2 text-sm disabled:opacity-50"
            >
              {isConnecting ? "Connecting…" : `Connect ${connector.name}`}
            </button>
          ))}
        </section>
      )}

      {isConnected && (
        <section className="flex w-full flex-col items-center gap-6">
          <p className="font-mono text-xs break-all opacity-70">{address}</p>

          {isWrongNetwork ? (
            <div className="flex flex-col items-center gap-2 text-center">
              <p className="text-sm">
                Wrong network. CriptoClase only exists on the local chain.
              </p>
              <button
                type="button"
                onClick={() => switchChain({ chainId: hardhat.id })}
                disabled={isSwitching}
                className="rounded border px-4 py-2 text-sm disabled:opacity-50"
              >
                {isSwitching ? "Switching…" : "Switch to the local network"}
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center">
                <p className="text-5xl font-semibold tabular-nums">
                  {isBalanceLoading ? "…" : (balance?.toString() ?? "0")}
                </p>
                <p className="text-sm opacity-70">
                  {symbol ?? "CCL"} · {isTeacher ? "teacher" : "student"}
                </p>
              </div>

              <RewardCatalog balance={balance} />

              {isTeacher && (
                <>
                  <RewardForm />
                  <CreateRewardForm />
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => disconnect()}
            className="rounded border px-4 py-2 text-sm"
          >
            Disconnect
          </button>
        </section>
      )}
    </main>
  );
}
