"use client";

import { useCallback, useState } from "react";
import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { useSession } from "@/lib/session";
import { token } from "@/lib/token";
import { useClass } from "@/lib/useClasses";
import { useVoucherClaims } from "@/lib/useVoucherClaims";
import {
  MAX_CARDS_PER_BATCH,
  type PrintableCard,
  useVouchers,
} from "@/lib/useVouchers";
import { VoucherPrintSheet } from "@/components/VoucherPrintSheet";

type Props = { classId: number };

/**
 * The teacher's voucher cards for one class: create, switch on and off, print, re-print.
 *
 * A card is worth 1 CCL taken from the teacher's own balance, and that balance is one pool
 * shared by every class they run. The hint at the top is there because a card that is on
 * but cannot pay fails on the student's side, with the teacher nowhere in sight.
 */
export function VoucherPanel({ classId }: Props) {
  const { session } = useSession();
  const address = session?.account.address;
  const { classData } = useClass(classId);

  const { data: balance } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address), refetchInterval: 4000 },
  });

  const {
    cards,
    isLoading,
    register,
    setActive,
    decryptAll,
    newBatch,
    clearNewBatch,
    registered,
    isRegistering,
    isBusy,
    pendingCard,
    error,
  } = useVouchers(classId);

  const { claims, isError: isClaimsError } = useVoucherClaims(
    classId,
    cards.map((card) => card.address),
  );

  const [count, setCount] = useState("10");
  const [sheet, setSheet] = useState<PrintableCard[] | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [isReprinting, setIsReprinting] = useState(false);

  const parsedCount = Number(count);
  const isValidCount =
    Number.isInteger(parsedCount) &&
    parsedCount >= 1 &&
    parsedCount <= MAX_CARDS_PER_BATCH;

  const closeSheet = useCallback(() => setSheet(null), []);
  const failSheet = useCallback((message: string) => setPrintError(message), []);

  function handleRegister(event: React.FormEvent) {
    event.preventDefault();
    if (!isValidCount || isBusy) return;
    setPrintError(null);
    clearNewBatch();
    void register(parsedCount);
  }

  function handleSetActive(card: Address, active: boolean) {
    setPrintError(null);
    void setActive(card, active);
  }

  async function handleReprint() {
    if (isReprinting || sheet) return;
    setPrintError(null);
    setIsReprinting(true);
    try {
      setSheet(await decryptAll());
    } catch (cause) {
      setPrintError((cause as Error).message);
    } finally {
      setIsReprinting(false);
    }
  }

  function handlePrintNew() {
    if (!newBatch) return;
    setSheet(newBatch);
    clearNewBatch();
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-sm font-medium">Tarjetas con QR</h2>

      <p className="text-xs opacity-70">
        Cada tarjeta activada paga 1 CCL a la primera persona anotada en la clase que
        la escanee, y se apaga sola. El pago sale de tu saldo, que es uno solo para
        todas tus clases: ahora tienes {balance?.toString() ?? "…"} CCL. Si llega a 0,
        los cobros fallan.
      </p>

      <form onSubmit={handleRegister} className="flex flex-col gap-2 border-t pt-3">
        <label className="flex flex-col gap-1 text-xs font-medium opacity-70">
          Cantidad de tarjetas nuevas (máximo {MAX_CARDS_PER_BATCH})
          <input
            type="number"
            min={1}
            max={MAX_CARDS_PER_BATCH}
            value={count}
            onChange={(event) => setCount(event.target.value)}
            className="rounded border bg-transparent px-3 py-2 text-sm"
          />
        </label>

        <button
          type="submit"
          disabled={!isValidCount || isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-40"
        >
          {isRegistering ? "Registrando…" : "Crear tarjetas"}
        </button>
      </form>

      {registered && newBatch && (
        <div className="flex flex-col gap-2 rounded border p-3">
          <p className="text-sm">
            Se registraron {newBatch.length} tarjetas. Imprímelas ahora; más adelante
            puedes volver a imprimirlas desde cualquier computadora.
          </p>
          <button
            type="button"
            onClick={handlePrintNew}
            className="rounded border px-4 py-2 text-sm"
          >
            Imprimir tarjetas nuevas
          </button>
        </div>
      )}

      {cards.length === 0 ? (
        <p className="text-sm opacity-70">
          {isLoading ? "Cargando…" : "Todavía no hay tarjetas en esta clase."}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {cards.map((card) => (
              <li
                key={card.address}
                className="flex items-center justify-between gap-3 rounded border p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    Tarjeta {card.number} ·{" "}
                    <span className={card.active ? "text-green-600" : "opacity-70"}>
                      {card.active ? "Activa" : "Inactiva"}
                    </span>
                  </p>
                  <p className="text-xs opacity-50">
                    {card.round === 0
                      ? "Nunca se activó"
                      : `Ronda ${card.round}`}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleSetActive(card.address, !card.active)}
                  disabled={isBusy}
                  className="shrink-0 rounded border px-3 py-1.5 text-sm disabled:opacity-40"
                >
                  {pendingCard === card.address
                    ? "Guardando…"
                    : card.active
                      ? "Desactivar"
                      : "Activar"}
                </button>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={handleReprint}
            disabled={isReprinting || sheet !== null}
            className="rounded border px-4 py-2 text-sm disabled:opacity-40"
          >
            {isReprinting ? "Preparando…" : "Imprimir todas las tarjetas de nuevo"}
          </button>
        </>
      )}

      {claims.length > 0 && (
        <div className="flex flex-col gap-1 border-t pt-3">
          <h3 className="text-xs font-medium opacity-70">Cobros recientes</h3>
          <ul className="flex flex-col gap-1">
            {claims.map((claim) => (
              <li key={`${claim.blockNumber}-${claim.logIndex}`} className="text-xs">
                Tarjeta {claim.cardNumber ?? "?"} →{" "}
                {claim.studentName ?? `${claim.student.slice(0, 8)}…`},{" "}
                {claim.timestamp === null
                  ? "—"
                  : new Date(claim.timestamp * 1000).toLocaleString("es")}
              </li>
            ))}
          </ul>
        </div>
      )}

      {isClaimsError && (
        <p className="text-sm text-red-500">
          No pudimos leer el historial de cobros. Se reintentará automáticamente.
        </p>
      )}

      {(printError || error) && (
        <p className="text-sm break-words text-red-500">
          {printError ?? error?.message.split("\n")[0]}
        </p>
      )}

      {sheet && (
        <VoucherPrintSheet
          cards={sheet}
          className={classData?.name ?? `Clase ${classId}`}
          onDone={closeSheet}
          onError={failSheet}
        />
      )}
    </section>
  );
}
