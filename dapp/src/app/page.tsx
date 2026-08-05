"use client";

import { useReadContract } from "wagmi";

import { AccessScreen } from "@/components/AccessScreen";
import { ClassQrCode } from "@/components/ClassQrCode";
import { CreateRewardForm } from "@/components/CreateRewardForm";
import { JoinClass } from "@/components/JoinClass";
import { RedemptionHistory } from "@/components/RedemptionHistory";
import { RewardCatalog } from "@/components/RewardCatalog";
import { RewardForm } from "@/components/RewardForm";
import { useSession } from "@/lib/session";
import { token } from "@/lib/token";

export default function Home() {
  const { session, isRestoring, signOut } = useSession();
  const address = session?.account.address;

  // Reads go straight to the node over HTTP, so they work before anyone signs in.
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

  const { data: isRegistered } = useReadContract({
    ...token,
    functionName: "isRegistered",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address), refetchInterval: 2000 },
  });

  // The session says which role was claimed; the chain says which one is real. Only the
  // address the contract was deployed with can act as the teacher, whatever was typed.
  const isTeacher =
    Boolean(address) && owner?.toLowerCase() === address?.toLowerCase();
  const claimedTeacherButIsNot =
    session?.role === "teacher" && owner !== undefined && !isTeacher;

  return (
    <main className="flex flex-1 flex-col items-center gap-8 p-8">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Supply cap: {cap?.toString() ?? "…"} {symbol ?? "CCL"}
        </p>
      </header>

      {isRestoring && <p className="text-sm opacity-70">Loading…</p>}

      {!isRestoring && !session && <AccessScreen />}

      {!isRestoring && session && (
        <section className="flex w-full flex-col items-center gap-6">
          <div className="text-center">
            <p className="text-sm font-medium">{session.displayName}</p>
            <p className="font-mono text-xs break-all opacity-50">{address}</p>
          </div>

          {claimedTeacherButIsNot ? (
            <div className="max-w-md rounded border border-red-500/50 bg-red-500/10 p-4 text-center text-sm">
              <p className="font-medium">This passphrase is not the teacher.</p>
              <p className="mt-1 text-xs opacity-80">
                The contract was deployed for a different address. Check the
                passphrase, or deploy a contract for this one:
              </p>
              <p className="mt-2 font-mono text-xs break-all">{address}</p>
            </div>
          ) : session.role === "student" && isRegistered === false ? (
            <JoinClass />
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

              <RedemptionHistory isTeacher={isTeacher} viewer={address} />

              {isTeacher && (
                <>
                  <RewardForm />
                  <CreateRewardForm />
                  <ClassQrCode />
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={signOut}
            className="rounded border px-4 py-2 text-sm"
          >
            Sign out
          </button>
        </section>
      )}
    </main>
  );
}
