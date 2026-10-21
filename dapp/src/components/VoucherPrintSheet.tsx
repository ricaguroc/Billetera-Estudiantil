"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { buildClaimLink } from "@/lib/voucherKeys";
import type { PrintableCard } from "@/lib/useVouchers";

type Props = {
  cards: PrintableCard[];
  className: string;
  /** Called when the print dialog closes, whether the sheet was printed or cancelled. */
  onDone(): void;
  /** Called with a user-facing message when the sheet could not be prepared for printing. */
  onError(message: string): void;
};

/**
 * A page of voucher cards, rendered outside the app and printed with the browser dialog.
 *
 * It mounts into `document.body` through a portal and carries `.voucher-print-root`; the
 * `@media print` rules in `globals.css` hide everything else, so the paper shows only the
 * cards. On screen the sheet is hidden. QR codes are generated first and the dialog opens
 * only when every one is ready, otherwise a card could print blank.
 */
export function VoucherPrintSheet({ cards, className, onDone, onError }: Props) {
  const [qrs, setQrs] = useState<string[] | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Survives StrictMode's effect replay, so the dialog opens once per sheet.
  const printed = useRef(false);

  useEffect(() => {
    let active = true;
    const origin = window.location.origin;

    Promise.all(
      cards.map((card) =>
        QRCode.toDataURL(buildClaimLink(origin, card.key), { width: 240, margin: 1 }),
      ),
    )
      .then((urls) => {
        if (active) setQrs(urls);
      })
      .catch(() => {
        if (!active) return;
        onError("No se pudieron generar los códigos QR. Inténtalo de nuevo.");
        onDone();
      });

    return () => {
      active = false;
    };
  }, [cards, onDone, onError]);

  useEffect(() => {
    if (!qrs) return;
    let active = true;

    // Printing right after commit could catch an image before it is decoded.
    const images = Array.from(rootRef.current?.querySelectorAll("img") ?? []);
    Promise.all(images.map((image) => image.decode()))
      .then(() => {
        if (!active || printed.current) return;
        printed.current = true;
        window.addEventListener("afterprint", onDone, { once: true });
        window.print();
      })
      .catch(() => {
        if (!active) return;
        onError("No se pudieron preparar las tarjetas para imprimir. Inténtalo de nuevo.");
        onDone();
      });

    return () => {
      active = false;
      window.removeEventListener("afterprint", onDone);
    };
  }, [qrs, onDone, onError]);

  if (!qrs) return null;

  return createPortal(
    <>
      <div ref={rootRef} className="voucher-print-root">
        {cards.map((card, i) => (
          <div key={card.number} className="voucher-card">
            {/* A data: URL from the `qrcode` package, not an optimizable remote asset. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrs[i]} alt={`Código QR de la tarjeta ${card.number}`} />
            <p>
              Tarjeta {card.number} · {className}
            </p>
          </div>
        ))}
      </div>
      {/* Fallback in case `afterprint` never fires; hidden on paper with everything else. */}
      <button
        type="button"
        onClick={onDone}
        className="fixed right-4 bottom-4 rounded border bg-white px-4 py-2 text-sm text-black shadow"
      >
        Cerrar
      </button>
    </>,
    document.body,
  );
}
