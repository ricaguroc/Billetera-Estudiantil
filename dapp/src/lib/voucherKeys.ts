import { type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * Voucher cards: the signing half.
 *
 * A card is a random secp256k1 key printed as a QR code. Whoever holds the key can sign a
 * claim, and the contract pays the claim out of the class teacher's balance. This module is
 * deliberately framework-free (no React, no "@/" alias, relative ".ts" imports only) so the
 * root test suite can import it and prove that the digest the dApp signs is the digest
 * `CriptoClaseToken.claimVoucher` verifies. That parity is not checked anywhere else: the
 * contract exposes no digest view, because one would cost bytecode and a test costs nothing.
 *
 * The EIP-712 domain below must match `EIP712("CriptoClase", "1")` in the contract.
 */

/** Name and version of the contract's EIP-712 domain. */
export const VOUCHER_DOMAIN_NAME = "CriptoClase";
export const VOUCHER_DOMAIN_VERSION = "1";

/**
 * The typed data a card signs. Field order and types must match `VOUCHER_CLAIM_TYPEHASH`
 * in the contract, or every signature is rejected.
 *
 * - `claimer` ties the signature to one student, which only defeats copying an already-signed
 *   claim out of the mempool (the contract demands `msg.sender` equals it). It does not stop
 *   someone who photographed the QR: they hold the card key and can sign for themselves, so
 *   any student enrolled in the card's class can claim first while it is active (accepted
 *   risk). The real limits are enrollment and one claim per activation.
 * - `round` ties it to one activation of the card: switching a card off and on again makes
 *   every earlier signature unusable.
 */
export const VOUCHER_TYPES = {
  VoucherClaim: [
    { name: "card", type: "address" },
    { name: "claimer", type: "address" },
    { name: "round", type: "uint64" },
    { name: "classId", type: "uint256" },
  ],
} as const;

export interface VoucherClaimInput {
  /** The card's private key, as read from the QR fragment. */
  cardKey: Hex;
  /** Chain the contract is deployed on. Part of the signed domain. */
  chainId: number;
  /** The token contract. Part of the signed domain. */
  contract: Address;
  /** The student who will submit the claim. */
  claimer: Address;
  /** The card's current activation count, as read from the contract. */
  round: bigint;
  /** The class the card was registered for. */
  classId: bigint;
}

/** Signs a claim with the card's own key. The card address is derived, never passed in. */
export async function signVoucherClaim(input: VoucherClaimInput): Promise<Hex> {
  const account = privateKeyToAccount(input.cardKey);

  return account.signTypedData({
    domain: {
      name: VOUCHER_DOMAIN_NAME,
      version: VOUCHER_DOMAIN_VERSION,
      chainId: input.chainId,
      verifyingContract: input.contract,
    },
    types: VOUCHER_TYPES,
    primaryType: "VoucherClaim",
    message: {
      card: account.address,
      claimer: input.claimer,
      round: input.round,
      classId: input.classId,
    },
  });
}
