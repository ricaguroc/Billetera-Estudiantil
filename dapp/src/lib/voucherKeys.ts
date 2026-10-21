import { bytesToHex, hexToBytes, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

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

/**
 * Voucher cards: the sealing and link half.
 *
 * Every card key is stored on chain, encrypted, so the teacher can re-print from any
 * computer. The AES-GCM key comes from HKDF-SHA256 over the teacher's own private key, not
 * from a password: that key already has 256 bits of entropy (PBKDF2 would add nothing and
 * cost minutes for a batch), it needs no extra prompt, and a password change re-encrypts the
 * same key, so existing cards stay readable. It exposes nothing new, since the teacher key
 * already controls activation and the funds a card pays out.
 *
 * Blob layout, raw bytes: `0x01 || iv(12) || ciphertext(32) + tag(16)` = 61 bytes. The card
 * address is both the HKDF salt and the AES-GCM AAD, so a blob only opens for the card it
 * was written for.
 */

const BLOB_VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const TAG_BYTES = 16;
const BLOB_BYTES = 1 + IV_BYTES + KEY_BYTES + TAG_BYTES;
const HKDF_INFO = "criptoclase.voucher.v1";

/** A fresh card: a random key and the address that gets registered on chain. */
export function generateCard(): { privateKey: Hex; address: Address } {
  const privateKey = generatePrivateKey();
  return { privateKey, address: privateKeyToAccount(privateKey).address };
}

async function deriveBlobKey(teacherKey: Hex, card: Address): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    hexToBytes(teacherKey) as BufferSource,
    "HKDF",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: hexToBytes(card) as BufferSource,
      info: new TextEncoder().encode(HKDF_INFO) as BufferSource,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Seals a card key for storage on chain. The card address is derived from the key. */
export async function encryptCardKey(teacherKey: Hex, cardKey: Hex): Promise<Hex> {
  const card = privateKeyToAccount(cardKey).address;
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveBlobKey(teacherKey, card);

  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: hexToBytes(card) as BufferSource },
      key,
      hexToBytes(cardKey) as BufferSource,
    ),
  );

  const blob = new Uint8Array(BLOB_BYTES);
  blob[0] = BLOB_VERSION;
  blob.set(iv, 1);
  blob.set(sealed, 1 + IV_BYTES);
  return bytesToHex(blob);
}

/**
 * Opens a card blob read from chain. Throws if the teacher key is wrong, the blob belongs to
 * another card, or it was altered: AES-GCM authenticates, so none of these yield a key.
 */
export async function decryptCardKey(teacherKey: Hex, card: Address, blob: Hex): Promise<Hex> {
  const bytes = hexToBytes(blob);

  if (bytes.length !== BLOB_BYTES || bytes[0] !== BLOB_VERSION) {
    throw new Error("The card blob has an unknown format.");
  }

  const key = await deriveBlobKey(teacherKey, card);
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.slice(1, 1 + IV_BYTES) as BufferSource,
      additionalData: hexToBytes(card) as BufferSource,
    },
    key,
    bytes.slice(1 + IV_BYTES) as BufferSource,
  );

  return bytesToHex(new Uint8Array(plain));
}

/**
 * The URL printed on a card. The key rides in the fragment, which a browser never sends to a
 * server. The `v1.` prefix cannot collide with a class link: a class slug is `[a-z0-9-]`
 * and never contains a dot.
 */
export function buildClaimLink(origin: string, cardKey: Hex): string {
  return `${origin}/claim#v1.${cardKey.slice(2)}`;
}

const FRAGMENT = /^v1\.([0-9a-fA-F]{64})$/;

/** Reads a card key out of a URL fragment, or `null` if it is not a voucher fragment. */
export function parseVoucherFragment(fragment: string): Hex | null {
  const match = FRAGMENT.exec(fragment.replace(/^#/, ""));
  return match ? (`0x${match[1].toLowerCase()}` as Hex) : null;
}

/**
 * Whether a fragment is in the voucher namespace (`v<digits>.…`), valid or not.
 *
 * Class routing uses this to stay out of the way: a class slug is `[a-z0-9-]` and never
 * holds a dot, so nothing a class link can carry matches. It is deliberately wider than
 * `parseVoucherFragment`, so a future or malformed voucher link is still never read as a
 * class code (no join attempt, no "class not found" banner).
 */
export function isVoucherFragment(fragment: string): boolean {
  return /^v\d+\./.test(fragment.replace(/^#/, ""));
}
