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
import { TransferForm } from "@/components/TransferForm";
import { VoucherPanel } from "@/components/VoucherPanel";
import { slugify } from "@/lib/identity";
import { useSession } from "@/lib/session";
import { token } from "@/lib/token";
import { useClass, useClassIdByName } from "@/lib/useClasses";
import { useClassFragment } from "@/lib/useClassFragment";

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

  // The class the URL fragment names, if any. `AccessScreen` reads this same fragment before
  // signing in; here it has to be read again because once a session exists `AccessScreen`
  // no longer renders, and the fragment must still be honoured — that is the bug this whole
  // block exists to fix. The `hashchange` listener inside the hook is what makes changing
  // the fragment without a reload (e.g. pasting a different class link) get caught too.
  const fragment = useClassFragment();
  const fragmentClassId = useClassIdByName(fragment);

  // The signed-in student's own class, read only so the conflict notice below can offer a
  // link back to it. Called unconditionally (rules of hooks); `useClass` no-ops when the id
  // is `null`.
  const ownClassId = session && session.role === "student" ? session.classId : null;
  const { classData: ownClassData } = useClass(ownClassId);

  // Whether the URL fragment names a class other than the one this student's session is
  // bound to. Not applicable to a teacher — their session is not scoped to a single class —
  // and deliberately skipped while `isJoining`, so suspending mid-enrolment never strands a
  // student who has already generated a key but not yet published it.
  //
  // The branching has to start from `fragment`, not from `fragmentClassId`. Both "no
  // fragment in the URL at all" and "a fragment that fails to resolve to any class" end up
  // as `null` once resolved — but only the second one is an actual conflict. Checking
  // `fragment` first is what tells those two cases apart; a bare `/` must never be treated
  // as a request to leave the current class.
  let studentFragmentStatus: "none" | "loading" | "conflict" = "none";
  if (session && session.role === "student" && !isJoining) {
    if (fragment === undefined) {
      // Not read yet (first client render). Render a loading state rather than the student
      // view, which would otherwise flash before possibly being swapped for `AccessScreen`.
      studentFragmentStatus = "loading";
    } else if (fragment === null) {
      // No fragment at all: not a request to view a different class, so no conflict.
      studentFragmentStatus = "none";
    } else if (fragmentClassId === undefined) {
      // A non-empty fragment was read but its on-chain resolution has not come back yet.
      studentFragmentStatus = "loading";
    } else if (fragmentClassId === session.classId) {
      studentFragmentStatus = "none";
    } else {
      // Resolved to a different class, or failed to resolve at all (unknown class name) —
      // either way the address bar names a class other than the one the session is signed
      // into, so both suspend the student view instead of silently ignoring the URL.
      studentFragmentStatus = "conflict";
    }
  }

  return (
    <main className="flex flex-1 flex-col items-center gap-8 p-8">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Techo máximo de emisión en toda la red: {cap?.toString() ?? "…"}{" "}
          {symbol ?? "CCL"}
        </p>
      </header>

      {isRestoring && <p className="text-sm opacity-70">Cargando…</p>}

      {!isRestoring && !session && <AccessScreen />}

      {!isRestoring && session && studentFragmentStatus === "loading" && (
        <p className="text-sm opacity-70">Cargando…</p>
      )}

      {!isRestoring && session && studentFragmentStatus === "conflict" && (
        <AccessScreen
          notice={
            <ClassConflictNotice
              displayName={session.displayName}
              ownClassName={ownClassData?.name}
              onSignOut={signOut}
            />
          }
        />
      )}

      {!isRestoring && session && studentFragmentStatus === "none" && (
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

                <TransferForm classId={session.classId} />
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
                  <VoucherPanel key={selectedClassId} classId={selectedClassId} />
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

/**
 * Shown above `AccessScreen` when a student is signed in but the URL fragment names a
 * different class than the one their session is bound to.
 *
 * Nothing about the stored session changes here — it still works for its own class, which is
 * why the link back to it exists at all. But signing in through the form below *would*
 * replace it, since only one session is kept in `localStorage` at a time. That is a real,
 * accepted consequence, so the student needs to be told before they type a password, not
 * after they lose access to the class they were just looking at.
 */
function ClassConflictNotice({
  displayName,
  ownClassName,
  onSignOut,
}: {
  displayName: string;
  ownClassName: string | undefined;
  onSignOut: () => void;
}) {
  return (
    <div className="flex w-full max-w-md flex-col gap-3 rounded border border-yellow-600/50 bg-yellow-600/10 p-4 text-sm">
      <p>
        Hay una sesión iniciada como <strong>{displayName}</strong> en otra
        clase. Este enlace corresponde a una clase distinta.
      </p>
      <p>
        Iniciar sesión en esta clase reemplazará la sesión actual: solo se
        guarda una sesión por vez.
      </p>
      <div className="flex items-center gap-4">
        {ownClassName && (
          <a href={`#${slugify(ownClassName)}`} className="text-xs underline">
            Volver a mi clase
          </a>
        )}
        <button
          type="button"
          onClick={onSignOut}
          className="rounded border px-3 py-1.5 text-xs"
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}
