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
 *
 * Note this file covers the TEACHER only. Students no longer derive a key from anything
 * they type: they get a random one, encrypted under their password and published on chain
 * (see `dapp/src/lib/keystore.ts`). There is nothing to mirror here for them.
 */
import { pathToFileURL } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

// Keep in sync with dapp/src/lib/identity.ts
export const ITERATIONS = 600_000;
export const TEACHER_SALT = "criptoclase:teacher:v1";

export async function deriveTeacherKey(passphrase) {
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
    256,
  );

  return `0x${Buffer.from(bits).toString("hex")}`;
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
