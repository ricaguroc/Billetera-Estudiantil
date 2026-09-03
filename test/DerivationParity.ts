import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deriveTeacherKey as deriveTeacherKeyInApp } from "../dapp/src/lib/identity.ts";
import { deriveTeacherKey as deriveTeacherKeyInScript } from "../scripts/teacher-address.mjs";

/**
 * The deployment script and the browser must derive the teacher's key identically.
 *
 * `scripts/teacher-address.mjs` prints the address written into the Ignition parameters
 * file, and the browser derives the key the teacher actually signs with. If those two ever
 * disagree — a changed salt, a different iteration count — the contract is deployed owned
 * by an address nobody can produce, and nothing can ever be minted or approved again. There
 * is no recovery from that, so it is worth a test rather than a comment.
 *
 * Students are out of scope here. They no longer derive a key from anything they type — see
 * `dapp/src/lib/keystore.ts` — they get a random key, encrypted under their password. There
 * is nothing left to keep in parity for them.
 */
describe("derivation parity between the deploy script and the dApp (teacher only)", function () {
  const PASSPHRASE_A =
    "anchor bridge cactus dolphin ember falcon garden hammer island jungle";
  const PASSPHRASE_B =
    "meadow nectar opal pebble quartz river summit teal umbrella violet";

  it("derives the same teacher account in the script and in the app", async function () {
    assert.equal(
      await deriveTeacherKeyInApp(PASSPHRASE_A),
      await deriveTeacherKeyInScript(PASSPHRASE_A),
    );
  });

  it("derives a stable key per passphrase, and a distinct one for a different passphrase", async function () {
    const first = await deriveTeacherKeyInApp(PASSPHRASE_A);
    const again = await deriveTeacherKeyInApp(PASSPHRASE_A);
    const other = await deriveTeacherKeyInApp(PASSPHRASE_B);

    assert.equal(first, again);
    assert.notEqual(first, other);
  });
});
