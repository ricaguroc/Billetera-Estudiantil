import { bytesToHex, hexToBytes, keccak256, toBytes, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";

// Explicit ".ts" and a relative path: the test suite at the repo root imports this
// module to exercise the encryption outside a browser, and its runner resolves
// neither the "@/" alias nor an extensionless relative import from inside dapp/.
import { normalizeName, slugify } from "./identity.ts";

/**
 * Encrypting a student's private key under their password.
 *
 * This is the piece that replaced deriving a student's key from their name. That earlier
 * scheme derived the key from the student's name plus a class code — two things the whole
 * classroom knew — so any student could sign in as any other and spend their rewards.
 *
 * The obvious repair is to fold a password into the same derivation. It is also the wrong
 * one, and the reason is worth stating plainly because it is the entire design:
 *
 *   PBKDF2 raises the cost of testing a guess. It does not create entropy.
 *
 * A key derived from "Boca2024" is a key worth "Boca2024", however many iterations are
 * applied — the attacker still only walks a dictionary, just more slowly. So instead the
 * key is generated at random, with real 256-bit entropy, and the password only guards the
 * box it sits in. That separation buys the property a derivation can never have: the
 * password can be changed by re-encrypting the same key, leaving the address and the
 * balance exactly where they were.
 *
 * This follows the pattern of Ethereum's Web3 Secret Storage keystore (the "v3" JSON that
 * geth writes), not its exact file format — there is nothing here to interoperate with.
 * The one deliberate departure is the cipher: v3 uses AES-128-CTR with a separate keccak
 * MAC, while this uses AES-GCM, which authenticates as part of decrypting. That means a
 * wrong password fails loudly instead of returning 32 bytes of garbage that would look
 * like a perfectly valid private key for some other, unfunded account.
 *
 * What this does NOT do, and what students must be told:
 *
 *   - There is no password recovery. Nobody holds a copy — not the teacher, not the
 *     contract. A forgotten password means the account is gone, and the only repair is
 *     for the teacher to release the name (`releaseSeat`) and re-issue the participations.
 *   - The ciphertext is published on chain, so it is public and permanent. An attacker
 *     copies it and grinds passwords offline on their own hardware, with nothing to rate
 *     limit them. The iteration count below is what makes that expensive; a weak password
 *     falls anyway.
 */

/**
 * PBKDF2 rounds. Paid once when a student signs in, and it is the only thing standing
 * between a published ciphertext and an offline dictionary attack.
 *
 * Recorded inside every blob rather than only here, so raising it later does not lock out
 * students whose keystore was written under the old cost.
 */
const ITERATIONS = 600_000;

/** 128 bits, per NIST SP 800-132. Random per keystore so one table cannot cover a class. */
const SALT_BYTES = 16;

/** 96 bits, the size AES-GCM is defined for. Random per encryption, and never reused. */
const IV_BYTES = 12;

/** Bumped only if the format below changes; every blob carries the version it was written with. */
const VERSION = 1;

/**
 * The shape stored on chain, as JSON.
 *
 * Self-describing on purpose: everything needed to decrypt except the password travels
 * with the ciphertext, so a blob written today still opens after the parameters change.
 */
type KeystoreBlob = {
  v: number;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  /** Hex, no 0x prefix — this is JSON, not chain data. */
  salt: string;
  cipher: "AES-GCM";
  iv: string;
  ciphertext: string;
};

/** Thrown when the password does not open the keystore. */
export class WrongPasswordError extends Error {
  constructor() {
    super("La contraseña no es correcta.");
    this.name = "WrongPasswordError";
  }
}

/** Thrown when the stored blob cannot be parsed at all — corrupt, or a future version. */
export class UnreadableKeystoreError extends Error {
  constructor(detail: string) {
    super(`No se pudo leer la cuenta guardada: ${detail}`);
    this.name = "UnreadableKeystoreError";
  }
}

/**
 * The index under which a student's keystore is filed.
 *
 * Hashed off chain because normalization — lowercase, accents stripped, spacing collapsed
 * — cannot be done in Solidity at any sane cost. It is a lookup key and nothing more: the
 * contract trusts it to find a record, never to prove who is asking.
 */
export function nameHash(fullName: string): Hex {
  return keccak256(toBytes(normalizeName(fullName)));
}

/**
 * The key a class name is stored and looked up under.
 *
 * Hashes the *slug* — the same form the URL carries — so the value here matches what the
 * app computes when resolving a `#name` link, and the contract's uniqueness check lines up
 * with what a link can actually address.
 */
export function classNameHash(name: string): Hex {
  return keccak256(toBytes(slugify(name)));
}

function toHex(bytes: Uint8Array): string {
  return bytesToHex(bytes).slice(2);
}

function fromHex(hex: string): Uint8Array {
  return hexToBytes(`0x${hex}`);
}

/** Stretches the password into the 256-bit key AES-GCM actually uses. */
async function deriveEncryptionKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    // Not extractable: nothing in this app ever needs to read the encryption key back,
    // and a key the runtime refuses to export cannot be leaked by a later mistake.
    false,
    ["encrypt", "decrypt"],
  );
}

async function encrypt(privateKey: Hex, password: string): Promise<Hex> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  const key = await deriveEncryptionKey(password, salt, ITERATIONS);

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    // The private key is encrypted as its raw 32 bytes rather than its hex text: half the
    // ciphertext, and no "0x" for an attacker to recognise as a correct guess.
    hexToBytes(privateKey) as BufferSource,
  );

  const blob: KeystoreBlob = {
    v: VERSION,
    kdf: "PBKDF2-SHA256",
    iterations: ITERATIONS,
    salt: toHex(salt),
    cipher: "AES-GCM",
    iv: toHex(iv),
    ciphertext: toHex(new Uint8Array(ciphertext)),
  };

  return bytesToHex(new TextEncoder().encode(JSON.stringify(blob)));
}

/**
 * Creates a brand new account for a student.
 *
 * `generatePrivateKey` is viem's, which draws from the platform CSPRNG and rejects the
 * vanishingly rare values that fall outside the secp256k1 group order.
 *
 * @returns the key to sign with, and the ciphertext to publish on chain.
 */
export async function createKeystore(
  password: string,
): Promise<{ privateKey: Hex; blob: Hex }> {
  const privateKey = generatePrivateKey();

  return { privateKey, blob: await encrypt(privateKey, password) };
}

/**
 * Re-encrypts a key the student already holds under a new password.
 *
 * The account is untouched — that is the whole reason the key was generated rather than
 * derived. The old password authorises the change implicitly: reaching this function at
 * all required unlocking the keystore first.
 */
export function rekeyKeystore(
  privateKey: Hex,
  newPassword: string,
): Promise<Hex> {
  return encrypt(privateKey, newPassword);
}

/**
 * Opens a keystore read back from the chain.
 *
 * @throws {WrongPasswordError} when the password is wrong. AES-GCM verifies its own tag,
 *         so this is a real answer rather than a guess about the plaintext.
 * @throws {UnreadableKeystoreError} when the blob itself does not parse.
 */
export async function unlockKeystore(
  blob: Hex,
  password: string,
): Promise<Hex> {
  let parsed: KeystoreBlob;

  try {
    parsed = JSON.parse(new TextDecoder().decode(hexToBytes(blob)));
  } catch (cause) {
    throw new UnreadableKeystoreError((cause as Error).message);
  }

  if (parsed.v !== VERSION) {
    throw new UnreadableKeystoreError(`versión ${parsed.v} desconocida`);
  }
  if (parsed.kdf !== "PBKDF2-SHA256" || parsed.cipher !== "AES-GCM") {
    throw new UnreadableKeystoreError("algoritmo desconocido");
  }

  const key = await deriveEncryptionKey(
    password,
    fromHex(parsed.salt),
    parsed.iterations,
  );

  let plaintext: ArrayBuffer;

  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromHex(parsed.iv) as BufferSource },
      key,
      fromHex(parsed.ciphertext) as BufferSource,
    );
  } catch {
    // WebCrypto reports every AES-GCM tag mismatch as the same opaque OperationError, and
    // in this app there is only one way to produce one: the wrong password.
    throw new WrongPasswordError();
  }

  return bytesToHex(new Uint8Array(plaintext));
}

/** Shortest password accepted. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Whether a password is long enough to publish a key under.
 *
 * A floor, not a guarantee. Because the ciphertext is public and permanent, the only
 * defence is that guessing is expensive, and a four-character password stays cheap at any
 * iteration count. Eight characters is the point where the 600 000 rounds above start to
 * mean something for a classroom-scale attacker; it would not be enough for real money.
 */
export function isAcceptablePassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH;
}
