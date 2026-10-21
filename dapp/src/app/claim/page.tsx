"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { usePublicClient, useReadContract } from "wagmi";

import { AccessScreen } from "@/components/AccessScreen";
import { JoinClass } from "@/components/JoinClass";
import { useSession } from "@/lib/session";
import { revertErrorName, token } from "@/lib/token";
import { useTokenWrite } from "@/lib/useTokenWrite";
import { useVoucherFragment } from "@/lib/useVoucherFragment";
import { type ClaimBlocker, claimBlocker } from "@/lib/voucherClaim";
import { signVoucherClaim } from "@/lib/voucherKeys";

const BLOCKER_MESSAGES: Record<ClaimBlocker, string> = {
  unknown: "Esta tarjeta no está registrada. Revisa que el código QR esté completo.",
  inactive:
    "Esta tarjeta no está activa: ya fue cobrada o el docente todavía no la activó.",
  teacher:
    "Estás con una sesión de docente. Cierra la sesión e ingresa como estudiante para cobrar.",
  "other-class":
    "Estás con una sesión de otra clase. Cierra la sesión e ingresa en la clase de esta tarjeta.",
  "no-balance": "El docente no tiene saldo suficiente para esta recompensa.",
};

/**
 * Where a voucher QR lands: `${origin}/claim#v1.<card key>`.
 *
 * The card key never leaves this component tree's memory. `useVoucherFragment` reads it once
 * and strips it from the address bar; nothing here writes it to storage or the console.
 * Sign-in happens on this same page precisely so the key survives it without being
 * persisted, and a reload means scanning the card again.
 */
export default function ClaimPage() {
  const cardKey = useVoucherFragment();

  return (
    <main className="flex flex-1 flex-col items-center gap-8 p-8">
      <header className="text-center">
        <h1 className="text-3xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">Cobrar una tarjeta</p>
      </header>

      {cardKey === undefined ? (
        <p className="text-sm opacity-70">Cargando…</p>
      ) : cardKey === null ? (
        <Notice>
          Este enlace no es una tarjeta válida. Si recargaste la página, escanea el
          código QR de la tarjeta otra vez.
        </Notice>
      ) : (
        <Claim key={cardKey} cardKey={cardKey} />
      )}
    </main>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="max-w-md text-center text-sm">{children}</p>;
}

function Claim({ cardKey }: { cardKey: Hex }) {
  const { session, isRestoring, signOut } = useSession();
  const publicClient = usePublicClient();
  const { write, error: writeError } = useTokenWrite();

  const card = useMemo(() => privateKeyToAccount(cardKey).address, [cardKey]);

  const {
    data: voucher,
    isLoading: isVoucherLoading,
    isError: isVoucherError,
    refetch: refetchVoucher,
  } = useReadContract({
    ...token,
    functionName: "getVoucher",
    args: [card],
    query: { refetchInterval: 3000 },
  });

  const classId = voucher?.exists ? voucher.classId : undefined;

  const { data: teacher } = useReadContract({
    ...token,
    functionName: "teacherOf",
    args: classId !== undefined ? [classId] : undefined,
    query: { enabled: classId !== undefined },
  });
  const { data: teacherBalance } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: teacher ? [teacher] : undefined,
    query: { enabled: Boolean(teacher), refetchInterval: 3000 },
  });

  const [phase, setPhase] = useState<"idle" | "claiming" | "done" | "failed">("idle");
  const [failure, setFailure] = useState<string | null>(null);
  // Synchronous lock: a second click in the same tick must not sign a second claim.
  const inFlight = useRef(false);

  if (isVoucherError && !voucher) {
    return (
      <section className="flex max-w-md flex-col items-center gap-3 text-center">
        <p className="text-sm">
          No pudimos leer la tarjeta. Revisa tu conexión e inténtalo de nuevo.
        </p>
        <button
          type="button"
          onClick={() => void refetchVoucher()}
          className="rounded border px-4 py-2 text-sm"
        >
          Reintentar
        </button>
      </section>
    );
  }

  if (isVoucherLoading || !voucher || isRestoring) {
    return <p className="text-sm opacity-70">Cargando la tarjeta…</p>;
  }

  // Checked before the blockers: once the claim lands the card is inactive by design.
  if (phase === "done") {
    return (
      <section className="flex max-w-md flex-col items-center gap-3 text-center">
        <p className="text-2xl font-semibold">Recibiste 1 CCL</p>
        <p className="text-sm opacity-70">La tarjeta ya quedó usada.</p>
        <Link href="/" className="rounded border px-4 py-2 text-sm">
          Ir a mi cuenta
        </Link>
      </section>
    );
  }

  const blocker = claimBlocker({
    voucher,
    session: session ? { role: session.role, classId: session.classId } : null,
    teacherBalance,
  });

  // Once a claim is under way the card turns inactive by design (it mines before the receipt
  // resolves), and after a failure the stored message explains why. Neither may be replaced
  // by a blocker notice, so the claim UI keeps rendering in those phases.
  if (phase !== "claiming" && phase !== "failed") {
    // Facts about the card itself are reported before asking anyone to sign in.
    if (blocker === "unknown" || blocker === "inactive") {
      return <Notice>{BLOCKER_MESSAGES[blocker]}</Notice>;
    }

    if (!session) {
      return (
        <>
          {blocker === "no-balance" && <Notice>{BLOCKER_MESSAGES[blocker]}</Notice>}
          <p className="max-w-md text-center text-sm opacity-70">
            Ingresa a tu clase para cobrar esta tarjeta.
          </p>
          <AccessScreen classId={Number(voucher.classId)} />
        </>
      );
    }

    if (blocker === "teacher" || blocker === "other-class") {
      return (
        <section className="flex max-w-md flex-col items-center gap-3 text-center">
          <p className="text-sm">{BLOCKER_MESSAGES[blocker]}</p>
          <button type="button" onClick={signOut} className="rounded border px-4 py-2 text-sm">
            Cerrar sesión
          </button>
        </section>
      );
    }

    // A brand new student is still publishing their account; the claim waits for it.
    if (session.pendingKeystore !== null) {
      return <JoinClass />;
    }
  }

  // A claim can only start with a session, so this is unreachable in the phases above.
  if (!session) return null;

  async function handleClaim() {
    if (inFlight.current || !session || !publicClient || !voucher) return;
    inFlight.current = true;
    setPhase("claiming");
    setFailure(null);

    try {
      const signature = await signVoucherClaim({
        cardKey,
        chainId: hardhat.id,
        contract: token.address,
        claimer: session.account.address,
        round: voucher.round,
        classId: voucher.classId,
      });

      const sent = await write({ functionName: "claimVoucher", args: [card, signature] });
      if (!sent) {
        // `write` holds the reason; it is mapped to a message below.
        setPhase("failed");
        return;
      }

      // Confirm by the receipt of THIS transaction, not by a balance that may have moved
      // for any other reason.
      let receipt;
      try {
        receipt = await publicClient.waitForTransactionReceipt({ hash: sent });
      } catch {
        // The wait timed out, but the transaction may have landed. If the card is now
        // inactive, the claim most likely went through.
        const { data: latest } = await refetchVoucher();
        setFailure(
          latest?.exists && !latest.active
            ? "El cobro probablemente se completó, pero no pudimos confirmarlo. Revisa tu saldo antes de intentarlo de nuevo."
            : "No pudimos confirmar el cobro. Revisa tu saldo antes de intentarlo de nuevo.",
        );
        setPhase("failed");
        return;
      }
      if (receipt.status === "success") {
        setPhase("done");
      } else {
        setFailure(
          "La red rechazó el cobro. Es posible que otra persona haya cobrado antes la tarjeta.",
        );
        setPhase("failed");
      }
    } catch {
      // Deliberately drops the cause so nothing derived from the card key is surfaced.
      setFailure(
        "No pudimos confirmar el cobro. Revisa tu saldo antes de intentarlo de nuevo.",
      );
      setPhase("failed");
    } finally {
      inFlight.current = false;
    }
  }

  const errorName = revertErrorName(writeError);
  const writeMessage = writeError
    ? errorName === "VoucherNotActive"
      ? "Esta tarjeta ya no está activa: alguien la cobró antes o el docente la desactivó."
      : errorName === "ERC20InsufficientBalance"
        ? BLOCKER_MESSAGES["no-balance"]
        : errorName === "NotEnrolled"
          ? "No estás anotado en la clase de esta tarjeta."
          : "No se pudo enviar el cobro. Inténtalo de nuevo."
    : null;

  return (
    <section className="flex max-w-md flex-col items-center gap-4 text-center">
      <p className="text-sm font-medium">{session.displayName}</p>
      <p className="text-sm opacity-70">Esta tarjeta paga 1 CCL a quien la cobre primero.</p>

      {blocker === "no-balance" && (
        <p className="text-sm text-red-500">{BLOCKER_MESSAGES[blocker]}</p>
      )}

      <button
        type="button"
        onClick={handleClaim}
        disabled={phase === "claiming" || blocker !== null}
        className="rounded border px-6 py-3 text-base disabled:opacity-40"
      >
        {phase === "claiming" ? "Cobrando…" : "Cobrar 1 CCL"}
      </button>

      {phase === "failed" && (
        <p className="text-sm break-words text-red-500">
          {failure ?? writeMessage ?? "No se pudo enviar el cobro. Inténtalo de nuevo."}
        </p>
      )}
    </section>
  );
}
