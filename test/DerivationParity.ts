import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  deriveStudentKey as deriveStudentKeyInApp,
  deriveTeacherKey as deriveTeacherKeyInApp,
  normalizeName as normalizeNameInApp,
} from "../dapp/src/lib/identity.ts";
import {
  deriveStudentKey as deriveStudentKeyInScript,
  deriveTeacherKey as deriveTeacherKeyInScript,
  normalizeName as normalizeNameInScript,
} from "../scripts/teacher-address.mjs";

/**
 * The deployment script and the browser must derive identically.
 *
 * `scripts/teacher-address.mjs` prints the address written into the Ignition parameters
 * file, and the browser derives the key the teacher actually signs with. If those two ever
 * disagree — a changed salt, a different iteration count, a normalization tweak applied to
 * only one of them — the contract is deployed owned by an address nobody can produce, and
 * nothing can be minted or approved again. There is no recovery from that, so it is worth
 * a test rather than a comment.
 */
describe("derivation parity between the deploy script and the dApp", function () {
  const PASSPHRASE =
    "anchor bridge cactus dolphin ember falcon garden hammer island jungle";
  const ENROLMENT_KEY = "anchor-bridge-cactus";

  it("normalizes names the same way", function () {
    for (const input of [
      "Juan Perez",
      "  JUAN   PÉREZ ",
      "María Ñandú",
      "ana gomez",
    ]) {
      assert.equal(normalizeNameInApp(input), normalizeNameInScript(input));
    }
  });

  it("derives the same teacher account", async function () {
    assert.equal(
      await deriveTeacherKeyInApp(PASSPHRASE),
      await deriveTeacherKeyInScript(PASSPHRASE),
    );
  });

  it("derives the same student account", async function () {
    assert.equal(
      await deriveStudentKeyInApp("Juan Perez", ENROLMENT_KEY),
      await deriveStudentKeyInScript("Juan Perez", ENROLMENT_KEY),
    );
  });

  it("reaches the same address however the name is typed", async function () {
    const typed = await deriveStudentKeyInApp("Juan Perez", ENROLMENT_KEY);
    const retyped = await deriveStudentKeyInApp("  JUAN   PÉREZ ", ENROLMENT_KEY);

    assert.equal(
      privateKeyToAccount(typed).address,
      privateKeyToAccount(retyped).address,
    );
  });

  it("keeps classes apart", async function () {
    const here = await deriveStudentKeyInApp("Juan Perez", ENROLMENT_KEY);
    const elsewhere = await deriveStudentKeyInApp("Juan Perez", "another-class");

    assert.notEqual(here, elsewhere);
  });

  it("keeps a teacher passphrase and a student name apart", async function () {
    const asTeacher = await deriveTeacherKeyInApp("juan perez");
    const asStudent = await deriveStudentKeyInApp("Juan Perez", "");

    assert.notEqual(asTeacher, asStudent);
  });
});
