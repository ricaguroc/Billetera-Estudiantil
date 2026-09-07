"use client";

import { useEffect, useState } from "react";
import { isAddress } from "viem";
import { useReadContract, useWaitForTransactionReceipt } from "wagmi";

import { useSession } from "@/lib/session";
import { revertErrorName, token } from "@/lib/token";
import { useRoster } from "@/lib/useRoster";
import { useTokenWrite } from "@/lib/useTokenWrite";

type Props = { classId: number };

/**
 * Lets a signed-in student pay CCL directly to a classmate.
 *
 * The recipient is a raw address typed into a text field, deliberately: this is the actual
 * crypto experience, and a dropdown of classmates would teach nothing about how a real
 * transfer works. `isAddress(value, { strict: true })` enforces the address's EIP-55
 * checksum casing, so a single mistyped letter is caught here, before anything is signed —
 * not after a transaction goes to the wrong place.
 *
 * The contract enforces the real rule (`PeerTransferNotAllowed` outside the sender's own
 * class), so the roster lookup below is only a courtesy: it resolves a valid address to a
 * name when it belongs to a classmate, and warns plainly when it does not, before the
 * student wastes a signature on a transfer the chain will refuse.
 */
export function TransferForm({ classId }: Props) {
  const { session } = useSession();
  const address = session?.account.address;
  const { students } = useRoster(classId);

  const { data: balance, refetch: refetchBalance } = useReadContract({
    ...token,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address), refetchInterval: 2000 },
  });

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("1");
  const [copied, setCopied] = useState(false);

  const { write, hash, isPending, error, reset } = useTokenWrite();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const trimmedRecipient = recipient.trim();
  const isRecipientValid =
    trimmedRecipient.length > 0 && isAddress(trimmedRecipient, { strict: true });
  const classmate = isRecipientValid
    ? students.find(
        (student) => student.account.toLowerCase() === trimmedRecipient.toLowerCase(),
      )
    : undefined;
  const isOffRoster = isRecipientValid && classmate === undefined;

  const parsedAmount = Number(amount);
  const hasValidAmount = Number.isInteger(parsedAmount) && parsedAmount > 0;
  const cannotAfford =
    hasValidAmount && balance !== undefined && balance < BigInt(parsedAmount);

  const isValid = isRecipientValid && hasValidAmount && !cannotAfford;
  const isBusy = isPending || isConfirming;

  const revertName = error ? revertErrorName(error) : undefined;
  const isInsufficientBalance = revertName === "ERC20InsufficientBalance";
  const isNotClassmate = revertName === "PeerTransferNotAllowed";

  // The balance already polls every couple of seconds, but a student who just sent CCL
  // should see it drop the instant the transaction confirms, not on the next poll — the
  // same pattern `RedemptionHistory` uses to refresh its list on confirmation.
  useEffect(() => {
    if (isSuccess) refetchBalance();
  }, [isSuccess, refetchBalance]);

  function handleRecipientChange(event: React.ChangeEvent<HTMLInputElement>) {
    reset();
    setRecipient(event.target.value);
  }

  function handleAmountChange(event: React.ChangeEvent<HTMLInputElement>) {
    reset();
    setAmount(event.target.value);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    write({
      functionName: "transfer",
      args: [trimmedRecipient as `0x${string}`, BigInt(parsedAmount)],
    });
  }

  async function handleCopyOwnAddress() {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-sm font-medium">Transferir CCL a un compañero</h2>

      <div className="flex flex-col gap-1">
        <p className="text-xs opacity-70">
          Dirección propia — compartir con un compañero para recibir CCL
        </p>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate font-mono text-xs opacity-70">
            {address}
          </p>
          <button
            type="button"
            onClick={handleCopyOwnAddress}
            className="shrink-0 rounded border px-3 py-1.5 text-xs"
          >
            {copied ? "Copiada" : "Copiar"}
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3 border-t pt-3">
        <label className="flex flex-col gap-1 text-xs opacity-70">
          Dirección del compañero
          <input
            value={recipient}
            onChange={handleRecipientChange}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            className="rounded border px-3 py-2 font-mono text-sm"
          />
        </label>

        <p className="text-xs opacity-60">
          La dirección combina mayúsculas y minúsculas a propósito: es un
          checksum (EIP-55). Un error de tipeo se detecta acá, antes de firmar
          nada.
        </p>

        {trimmedRecipient.length > 0 && !isRecipientValid && (
          <p className="text-xs text-red-500">
            Esa dirección no es válida. Verificar que esté completa y bien
            escrita.
          </p>
        )}
        {classmate && (
          <p className="text-xs text-green-600">
            Destinatario: <span className="font-medium">{classmate.name}</span>
          </p>
        )}
        {isOffRoster && (
          <p className="text-xs text-red-500">
            Esa dirección no pertenece a nadie de esta clase. El contrato
            rechazará la transferencia: solo se permite pagar a un compañero
            de la misma clase.
          </p>
        )}

        <label className="flex flex-col gap-1 text-xs opacity-70">
          Monto en CCL
          <input
            value={amount}
            onChange={handleAmountChange}
            type="number"
            min={1}
            step={1}
            className="rounded border px-3 py-2 text-sm"
          />
        </label>

        {hasValidAmount && cannotAfford && (
          <p className="text-xs text-red-500">El saldo no alcanza.</p>
        )}

        <button
          type="submit"
          disabled={!isValid || isBusy}
          className="rounded border px-4 py-2 text-sm disabled:opacity-50"
        >
          {isPending ? "Firmando…" : isConfirming ? "Confirmando…" : "Transferir"}
        </button>

        {isSuccess && (
          <p className="text-sm text-green-600">Transferencia confirmada.</p>
        )}
        {isInsufficientBalance && (
          <p className="text-sm break-words text-red-500">
            El saldo no alcanza para esta transferencia.
          </p>
        )}
        {isNotClassmate && (
          <p className="text-sm break-words text-red-500">
            El contrato rechazó la transferencia: solo se permite pagar a un
            compañero de la misma clase.
          </p>
        )}
        {error && !isInsufficientBalance && !isNotClassmate && (
          <p className="text-sm break-words text-red-500">
            {error.message.split("\n")[0]}
          </p>
        )}
      </form>
    </section>
  );
}
