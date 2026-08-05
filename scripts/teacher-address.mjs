/**
 * Prints the address a teacher passphrase derives to, so it can be written into the
 * Ignition parameters file before deploying.
 *
 * The teacher's key never leaves their browser. Deployment only needs the address it
 * produces, which is what lets the contract be born already owned — with no window in
 * which an unclaimed role could be taken by whoever found the contract first.
 *
 * Usage:
 *   npm run teacher:address -- "word word word word word word word word word word"
 *
 * IMPORTANT: the constants below MUST stay identical to `dapp/src/lib/identity.ts`.
 * If they drift, this prints an address the teacher can never sign in as, and the contract
 * ends up owned by nobody. `test/DerivationParity.ts` asserts they match.
 */
import { pathToFileURL } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

// Keep in sync with dapp/src/lib/identity.ts
export const ITERATIONS = 600_000;
export const STUDENT_SALT = "criptoclase:student:v1";
export const TEACHER_SALT = "criptoclase:teacher:v1";

/** Mirror of `normalizeName` in identity.ts. */
export function normalizeName(input) {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

async function deriveKey(secret, salt) {
  const encoder = new TextEncoder();

  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(salt),
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    material,
    256,
  );

  return `0x${Buffer.from(bits).toString("hex")}`;
}

export function deriveTeacherKey(passphrase) {
  return deriveKey(passphrase.trim().replace(/\s+/g, " "), TEACHER_SALT);
}

export function deriveStudentKey(fullName, enrolmentKey) {
  return deriveKey(`${normalizeName(fullName)}@${enrolmentKey}`, STUDENT_SALT);
}

export async function teacherAddress(passphrase) {
  return privateKeyToAccount(await deriveTeacherKey(passphrase)).address;
}

// Run as a CLI only when invoked directly, so tests can import the functions above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passphrase = process.argv.slice(2).join(" ");

  if (!passphrase.trim()) {
    console.error('Usage: npm run teacher:address -- "your ten word passphrase"');
    process.exit(1);
  }

  console.log(await teacherAddress(passphrase));
}
