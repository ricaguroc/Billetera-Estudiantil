"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Address } from "viem";

import { classroomChainConfig } from "../lib/chain";
import { describeCountdown, secondsRemaining } from "../lib/time";
import { useLatestBlock } from "../lib/useLatestBlock";

/** EIP-681 token transfer request: wallets that support it prefill the payment. */
export function orderPaymentUri(
  token: Address,
  orderAddress: Address,
  amount: bigint,
): string {
  return `ethereum:${token}@${classroomChainConfig.id}/transfer?address=${orderAddress}&uint256=${amount.toString()}`;
}

type Props = {
  token: Address;
  orderAddress: Address;
  amount: bigint;
  expiresAt: bigint;
  symbol?: string;
};

/** QR of the payment request plus the plain address and amount as a fallback. */
export function OrderQr({ token, orderAddress, amount, expiresAt, symbol }: Props) {
  const { timestamp } = useLatestBlock();
  const [qr, setQr] = useState<string | null>(null);
  const uri = orderPaymentUri(token, orderAddress, amount);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(uri, { width: 320, margin: 1 })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQr(null);
      });
    return () => {
      active = false;
    };
  }, [uri]);

  const left = timestamp === undefined ? undefined : secondsRemaining(expiresAt, timestamp);

  if (left === 0n) {
    return (
      <div className="rounded border p-3 text-sm">
        <p className="text-xs">Este pedido venció.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded border p-3 text-sm">
      {qr && (
        // A data: URL from the `qrcode` package, not an optimizable remote asset.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={qr}
          alt="Código QR para pagar este pedido"
          className="mx-auto w-48 rounded bg-white p-2"
        />
      )}
      <p className="text-xs opacity-70">
        Si tu billetera no lee el código, envía exactamente {amount.toString()}{" "}
        {symbol ?? "monedas"} a esta dirección:
      </p>
      <p className="font-mono text-xs break-all">{orderAddress}</p>
      <p className="text-xs">
        {left === undefined
          ? "Calculando vigencia…"
          : `Vence en ${describeCountdown(left)}.`}
      </p>
    </div>
  );
}
