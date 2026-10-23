"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { useReadContract } from "wagmi";

import { classroomChainConfig, NATIVE_SYMBOL } from "../lib/chain";
import { classToken } from "../lib/contracts";
import { useClassStats } from "../lib/useClassStats";

/**
 * Print rules: only the guide is printed. Hidden nodes use display:none, so they take no
 * space and no blank trailing pages are produced; the guide's ancestors stay visible.
 */
const PRINT_CSS = `
@media print {
  /* Hide everything that is neither the guide, one of its ancestors nor inside it. */
  body *:not(#student-guide):not(:has(#student-guide)):not(#student-guide *) { display: none !important; }
  #student-guide { color: #000; background: #fff; }
}
`;

/** Printable onboarding sheet (TC-7): network settings, token QR and the teacher notes. */
export function StudentGuide({ cls }: { cls: Address }) {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const { data: name } = useReadContract({ ...classToken(cls), functionName: "name" });
  const { data: symbol } = useReadContract({ ...classToken(cls), functionName: "symbol" });
  const { data: stats } = useClassStats(cls);

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(cls, { width: 320, margin: 1 })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQr(null);
      });
    return () => {
      active = false;
    };
  }, [open, cls]);

  const rpcIsLocal = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i.test(
    classroomChainConfig.walletRpcUrl,
  );
  const windowDays = stats ? stats.refundWindow / 86_400 : undefined;

  return (
    <section className="flex flex-col gap-3 rounded border p-4">
      <style>{PRINT_CSS}</style>
      <div className="no-print flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Guía para alumnos</h3>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="rounded border px-3 py-1.5 text-xs"
          >
            {open ? "Ocultar guía" : "Ver guía"}
          </button>
          {open && (
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded border px-3 py-1.5 text-xs"
            >
              Imprimir
            </button>
          )}
        </div>
      </div>

      {open && rpcIsLocal && (
        <p role="alert" className="rounded border border-amber-500 p-3 text-xs text-amber-600">
          Aviso para el docente: la URL de RPC ({classroomChainConfig.walletRpcUrl}) apunta a
          este equipo y los alumnos no podrán usarla. Define NEXT_PUBLIC_WALLET_RPC_URL con una
          dirección accesible desde sus dispositivos antes de imprimir la guía.
        </p>
      )}

      {open && (
        <div id="student-guide" className="flex flex-col gap-4 text-sm">
          <h2 className="text-lg font-semibold">
            Guía de {name ?? "la clase"} ({symbol ?? "…"})
          </h2>

          <div className="flex flex-col gap-1">
            <h4 className="font-medium">1. Agrega la red a tu billetera</h4>
            <ul className="list-disc pl-5">
              <li>Nombre de la red: {classroomChainConfig.name}</li>
              <li>URL de RPC: {classroomChainConfig.walletRpcUrl}</li>
              <li>ID de cadena: {classroomChainConfig.id}</li>
              <li>Símbolo de la moneda: {NATIVE_SYMBOL}</li>
            </ul>
          </div>

          <div className="flex flex-col gap-1">
            <h4 className="font-medium">2. Agrega la moneda de la clase</h4>
            <p>
              Importa un token con esta dirección. Símbolo: {symbol ?? "…"}. Decimales: 0.
            </p>
            <p className="font-mono text-xs break-all">{cls}</p>
            {qr && (
              // A data: URL from the `qrcode` package, not an optimizable remote asset.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qr}
                alt="Código QR con la dirección del token de la clase"
                className="w-40 rounded bg-white p-2"
              />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <h4 className="font-medium">3. Paga un pedido</h4>
            <p>
              Cuando tu docente te muestre el código QR de un pedido, escanéalo o envía la
              cantidad exacta de monedas a la dirección indicada antes de que venza.
            </p>
          </div>

          <div className="flex flex-col gap-1 border-t pt-3">
            <h4 className="font-medium">Notas para el docente</h4>
            <p>
              Si un pedido pagado no se entrega ni se rechaza, cualquiera puede reembolsarlo
              cuando se cumple el plazo guardado al momento del pago. El plazo actual es de{" "}
              {windowDays === undefined ? "…" : windowDays} días (por defecto 30; rango de 30 a
              180). Cada pago conserva el plazo vigente cuando se hizo, así que cambiarlo después
              no afecta a los pagos anteriores.
            </p>
            <p>
              Antes de unas vacaciones largas, amplía el plazo para que los pagos pendientes no se
              reembolsen antes de que puedas entregarlos.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
