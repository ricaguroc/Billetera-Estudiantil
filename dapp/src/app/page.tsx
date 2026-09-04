"use client";

import { useState } from "react";
import { useReadContract } from "wagmi";

import { AccessScreen } from "@/components/AccessScreen";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { ClassQrCode } from "@/components/ClassQrCode";
import { CreateClass } from "@/components/CreateClass";
import { CreateRewardForm } from "@/components/CreateRewardForm";
import { JoinClass } from "@/components/JoinClass";
import { RedemptionHistory } from "@/components/RedemptionHistory";
import { Roster } from "@/components/Roster";
import { RewardCatalog } from "@/components/RewardCatalog";
import { RewardForm } from "@/components/RewardForm";
import { TeacherClasses } from "@/components/TeacherClasses";
import { useSession } from "@/lib/session";
import { token } from "@/lib/token";

export default function Home() {
  const { session, isRestoring, signOut } = useSession();
  const address = session?.account.address;

  // Which class the teacher is currently administering. Meaningless for a student, whose
  // session already carries the one class they belong to.
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);

  // Reads go straight to the node over HTTP, so they work before anyone signs in.
  const { data: symbol } = useReadContract({ ...token, functionName: "symbol" });
  const { data: cap } = useReadContract({ ...token, functionName: "cap" });

  const { data: balance, isLoading: isBalanceLoading } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    // `useReadContract` reads once and caches. Polling is what makes a balance changed
    // from outside the app show up without a reload.
    query: { enabled: Boolean(address), refetchInterval: 2000 },
  });

  // Set as soon as `enrollStudent` runs and cleared once `JoinClass` confirms the on-chain
  // publish — see the field's doc comment in `session.tsx`.
  const isJoining = session?.role === "student" && session.pendingKeystore !== null;

  // The teacher's counterpart: set by `registerTeacherClass`, cleared once `CreateClass`
  // gets the class on chain. There is no owner-based check any more — a teacher is anyone
  // holding a registered teacher keystore, which `signInTeacher` already verified.
  const isCreatingClass =
    session?.role === "teacher" && session.pendingClass !== null;

  return (
    <main className="flex flex-1 flex-col items-center gap-8 p-8">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Tope global: {cap?.toString() ?? "…"} {symbol ?? "CCL"}
        </p>
      </header>

      {isRestoring && <p className="text-sm opacity-70">Cargando…</p>}

      {!isRestoring && !session && <AccessScreen />}

      {!isRestoring && session && (
        <section className="flex w-full flex-col items-center gap-6">
          <div className="text-center">
            <p className="text-sm font-medium">{session.displayName}</p>
            <p className="font-mono text-xs break-all opacity-50">{address}</p>
          </div>

          {session.role === "student" ? (
            isJoining ? (
              <JoinClass />
            ) : session.classId === null ? (
              <p className="text-sm text-red-500">
                Esta cuenta no tiene una clase asociada. Volvé a ingresar con el
                enlace de tu clase.
              </p>
            ) : (
              <>
                <div className="flex flex-col items-center">
                  <p className="text-5xl font-semibold tabular-nums">
                    {isBalanceLoading ? "…" : (balance?.toString() ?? "0")}
                  </p>
                  <p className="text-sm opacity-70">{symbol ?? "CCL"} · estudiante</p>
                </div>

                <RewardCatalog classId={session.classId} balance={balance} />
                <RedemptionHistory
                  classId={session.classId}
                  isTeacher={false}
                  viewer={address}
                />
                <ChangePasswordForm />
              </>
            )
          ) : isCreatingClass ? (
            <CreateClass />
          ) : (
            <>
              <div className="flex flex-col items-center">
                <p className="text-sm opacity-70">{symbol ?? "CCL"} · docente</p>
              </div>

              <TeacherClasses
                selectedClassId={selectedClassId}
                onSelect={setSelectedClassId}
              />

              {selectedClassId !== null && (
                <>
                  <Roster classId={selectedClassId} />
                  <RewardForm classId={selectedClassId} />
                  <CreateRewardForm classId={selectedClassId} />
                  <RewardCatalog classId={selectedClassId} balance={balance} />
                  <RedemptionHistory
                    classId={selectedClassId}
                    isTeacher={true}
                    viewer={address}
                  />
                  <ClassQrCode classId={selectedClassId} />
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={signOut}
            className="rounded border px-4 py-2 text-sm"
          >
            Cerrar sesión
          </button>
        </section>
      )}
    </main>
  );
}
