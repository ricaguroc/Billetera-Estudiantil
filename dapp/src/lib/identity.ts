import { bytesToHex, type Hex } from "viem";

/**
 * Identity in an app with no server and no login.
 *
 * Nothing here checks a password against a database, because there is no database. The
 * only thing that proves identity on a chain is a signature, and the only thing that
 * produces one is a private key. So the question is never "is this password right", it is
 * "how does this person come to hold their key".
 *
 * Two answers live in this codebase, and the difference between them is deliberate:
 *
 *   Teacher — the key is *derived*, right here, from a high-entropy passphrase this app
 *   generates and nobody else knows. It has to be high-entropy: the teacher owns the
 *   contract and can mint without limit, this derivation is public, and the owner's
 *   address is written on chain, so candidate passphrases can be ground through offline.
 *   Ten generated words is what makes that race unwinnable. There is nothing to publish
 *   and nothing to store — the passphrase alone reproduces the key on any device.
 *
 *   Student — the key is *generated at random* and then encrypted under a password the
 *   student chooses, with the ciphertext published on chain. See `keystore.ts`, which
 *   explains at length why a student's key is not derived the way the teacher's is.
 *
 * The teacher can be trusted with ten random words on paper. A class of teenagers cannot,
 * and a password they can actually change is worth more to them than one they cannot.
 */

/**
 * PBKDF2 rounds for the teacher's passphrase. The cost is paid once per sign-in and is
 * what makes grinding candidate passphrases expensive.
 */
const ITERATIONS = 600_000;

/**
 * A constant rather than a secret — its job is domain separation, so a teacher passphrase
 * can never collide with a key derived anywhere else in the system.
 */
const TEACHER_SALT = "criptoclase:teacher:v1";

/**
 * Reduces a typed name to a single canonical form.
 *
 * This function is load-bearing. A student who types "Pérez" one week and "perez" the next
 * must land on the same keystore, or they are told their name is free and offered a brand
 * new account — with none of their participations in it, and no error to explain why.
 * Case, accents and stray spacing are all removed for that reason.
 *
 * `NFD` splits accented characters into a base letter plus a combining mark, which the
 * following replace then strips — "é" becomes "e".
 */
export function normalizeName(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether a student typed enough to identify themselves: a first name and a surname.
 *
 * Two students who normalize to the same name compete for one seat on the roster — the
 * first to enrol takes it and the second is turned away — so the form insists on both.
 */
export function isCompleteName(input: string): boolean {
  return normalizeName(input).split(" ").filter(Boolean).length >= 2;
}

/**
 * The key a teacher reaches with their passphrase.
 *
 * Not tied to any class: the same passphrase produces the same teacher across every class
 * they run. Whitespace is collapsed so a stray double space between words is forgiven.
 */
export async function deriveTeacherKey(passphrase: string): Promise<Hex> {
  const encoder = new TextEncoder();

  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase.trim().replace(/\s+/g, " ")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(TEACHER_SALT),
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    material,
    // A secp256k1 private key is 32 bytes. Values outside the curve's order would be
    // invalid, but the odds of landing on one are around 1 in 2^128 — not worth handling.
    256,
  );

  return bytesToHex(new Uint8Array(bits));
}
