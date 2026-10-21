"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import { usePublicClient, useReadContract, useWaitForTransactionReceipt } from "wagmi";

import { useSession } from "@/lib/session";
import { token } from "@/lib/token";
import { useTokenWrite } from "@/lib/useTokenWrite";
import { decryptCardKey, encryptCardKey, generateCard } from "@/lib/voucherKeys";

/** Cards per registration transaction: about 140k gas each, so this stays under the block limit. */
export const MAX_CARDS_PER_BATCH = 50;

export type VoucherCard = {
  /** 1-based position within the class; this is the number printed on the card. */
  number: number;
  address: Address;
  active: boolean;
  /** How many times the card has been switched on. 0 means never activated. */
  round: number;
  /** The encrypted card key, as stored on chain. */
  blob: Hex;
};

/** A card that can be printed: its number and the key its QR code carries. */
export type PrintableCard = { number: number; address: Address; key: Hex };

/** Thrown when the stored card keys do not open under the signed-in teacher's key. */
export class VoucherDecryptError extends Error {
  constructor() {
    super("No se pudieron abrir las tarjetas guardadas con esta cuenta de docente.");
    this.name = "VoucherDecryptError";
  }
}

/**
 * A class's voucher cards: the on-chain list, plus registering, switching and re-printing.
 *
 * Card keys are generated and sealed here and only ever leave this module as an encrypted
 * blob on its way to the chain. The plaintext keys of a fresh batch are kept in memory just
 * long enough to print them; after that they can only be recovered by decrypting the blobs.
 */
export function useVouchers(classId: number) {
  const { session } = useSession();

  const { data, isLoading, refetch } = useReadContract({
    ...token,
    functionName: "getVouchers",
    args: [BigInt(classId)],
    query: { refetchInterval: 4000 },
  });

  const [addresses, vouchers] = data ?? [[], []];
  const cards: VoucherCard[] = addresses.map((address, i) => ({
    number: i + 1,
    address,
    active: vouchers[i].active,
    round: Number(vouchers[i].round),
    blob: vouchers[i].blob,
  }));

  const { write, reset, hash, isPending, error, pendingArgs } = useTokenWrite();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });
  const publicClient = usePublicClient();

  // Plaintext keys of a registered batch. Held in memory only, and only ever set once the
  // registration receipt for `hash` has come back successful and the cards are numbered.
  const [batch, setBatch] = useState<{
    classId: number;
    hash: Hex;
    cards: PrintableCard[];
  } | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);

  // Synchronous lock: state updates are not visible to a second click in the same tick.
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const register = useCallback(
    async (count: number) => {
      if (inFlight.current) return;
      if (!session || !publicClient) return;
      if (!Number.isInteger(count) || count < 1 || count > MAX_CARDS_PER_BATCH) return;

      inFlight.current = true;
      // Clears the previous write so a card toggled earlier does not keep showing
      // "Guardando…" while this batch is being prepared.
      reset();
      setIsPreparing(true);
      setRegisterError(null);
      setBatch(null);
      try {
        const fresh = Array.from({ length: count }, generateCard);
        const blobs = await Promise.all(
          fresh.map((card) => encryptCardKey(session.privateKey, card.privateKey)),
        );

        const sent = await write({
          functionName: "registerVouchers",
          args: [BigInt(classId), fresh.map((card) => card.address), blobs],
        });
        // Rejected or failed to submit: `write` already holds the error, and the keys of
        // cards that never reached the chain are dropped here.
        if (!sent) return;

        let receipt;
        try {
          receipt = await publicClient.waitForTransactionReceipt({ hash: sent });
        } catch {
          // The transaction was already sent, so the cards may well be registered. A
          // generic failure here would invite a second batch and orphaned cards.
          if (mounted.current) {
            setRegisterError(
              "No pudimos confirmar el registro. Es posible que las tarjetas ya estén registradas: revisa la lista y usa «Imprimir todas las tarjetas de nuevo».",
            );
          }
          return;
        }
        if (receipt.status !== "success") {
          if (mounted.current) {
            setRegisterError("La red rechazó el registro de las tarjetas. Inténtalo de nuevo.");
          }
          return;
        }

        // Number the new cards from the on-chain order, which is what re-print uses.
        const refetched = await refetch();
        const onChain = refetched.data?.[0] ?? [];
        const numbered: PrintableCard[] = [];
        for (const card of fresh) {
          const index = onChain.findIndex(
            (address) => address.toLowerCase() === card.address.toLowerCase(),
          );
          if (index === -1) {
            if (mounted.current) {
              setRegisterError(
                "No se pudo confirmar el orden de las tarjetas nuevas. Usa «Imprimir todas las tarjetas de nuevo».",
              );
            }
            return;
          }
          numbered.push({ number: index + 1, address: card.address, key: card.privateKey });
        }
        numbered.sort((a, b) => a.number - b.number);

        if (mounted.current) setBatch({ classId, hash: sent, cards: numbered });
      } catch {
        // Deliberately drops the cause: it can carry key material from encryption.
        if (mounted.current) {
          setRegisterError("No se pudieron crear las tarjetas. Inténtalo de nuevo.");
        }
      } finally {
        inFlight.current = false;
        if (mounted.current) setIsPreparing(false);
      }
    },
    [session, publicClient, classId, write, reset, refetch],
  );

  const setActive = useCallback(
    (card: Address, active: boolean) => {
      reset();
      setRegisterError(null);
      return write({ functionName: "setVoucherActive", args: [card, active] });
    },
    [reset, write],
  );

  /** Re-print path: opens every stored blob with the signed-in teacher's key. */
  const decryptAll = useCallback(async (): Promise<PrintableCard[]> => {
    if (!session) throw new VoucherDecryptError();
    try {
      return await Promise.all(
        cards.map(async (card) => ({
          number: card.number,
          address: card.address,
          key: await decryptCardKey(session.privateKey, card.address, card.blob),
        })),
      );
    } catch {
      // Deliberately drops the cause: nothing from a failed decrypt is worth showing.
      throw new VoucherDecryptError();
    }
  }, [session, cards]);

  // Ignore a batch that belongs to another class.
  const newBatch = batch && batch.classId === classId ? batch.cards : null;

  const isBusy = isPreparing || isPending || isConfirming;
  const pendingCard =
    isBusy && pendingArgs && pendingArgs.length === 2
      ? (pendingArgs[0] as Address)
      : undefined;

  return {
    cards,
    isLoading,
    register,
    setActive,
    decryptAll,
    newBatch,
    clearNewBatch: () => setBatch(null),
    /** True once the registration receipt succeeded, so `newBatch` is safe to hand out. */
    registered: newBatch !== null,
    isRegistering: isPreparing || (isBusy && pendingCard === undefined),
    isBusy,
    pendingCard,
    error: registerError ? new Error(registerError) : error,
  };
}
