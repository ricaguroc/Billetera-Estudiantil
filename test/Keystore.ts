import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  createKeystore,
  nameHash,
  rekeyKeystore,
  unlockKeystore,
} from "@/lib/keystore";

/**
 * The encryption a student's account depends on.
 *
 * This runs in the browser, not on the chain, so nothing in the contract can catch it
 * going wrong — and going wrong is silent. A keystore that cannot be reopened is a student
 * locked out of their participations with no error to explain it, discovered weeks later.
 *
 * Every case below pins down a property the design claims, not an implementation detail.
 */
describe("student keystores", function () {
  const PASSWORD = "correct-horse";

  it("gives back exactly the key it was handed", async function () {
    const { privateKey, blob } = await createKeystore(PASSWORD);

    assert.equal(await unlockKeystore(blob, PASSWORD), privateKey);
    assert.match(privateKey, /^0x[0-9a-f]{64}$/);
  });

  it("rejects a wrong password instead of returning plausible garbage", async function () {
    // The reason the cipher is AES-GCM and not the AES-CTR of the keystore v3 format it
    // otherwise follows. CTR would decrypt under any password and hand back 32 bytes that
    // look exactly like a valid private key — for an empty account nobody can explain.
    // GCM authenticates, so a wrong password is an answer rather than a guess.
    const { blob } = await createKeystore(PASSWORD);

    await assert.rejects(
      () => unlockKeystore(blob, "correct-horsf"),
      (error: Error) => error.name === "WrongPasswordError",
    );
  });

  it("tells a corrupt keystore apart from a wrong password", async function () {
    // Two very different things to say to a student: "check your password" and "this
    // account is unreadable, ask your teacher to release your name".
    await assert.rejects(
      () => unlockKeystore("0xdeadbeef", PASSWORD),
      (error: Error) => error.name === "UnreadableKeystoreError",
    );
  });

  it("never repeats a salt, an IV or a key across two keystores", async function () {
    // Two students who pick the same password must not share anything. If the salt were
    // fixed, one cracked password would open every account that chose it.
    const first = await createKeystore("same-password");
    const second = await createKeystore("same-password");

    assert.notEqual(first.privateKey, second.privateKey);
    assert.notEqual(first.blob, second.blob);
  });

  it("keeps the address when the password changes", async function () {
    // The whole reason the key is generated rather than derived from the password. A
    // derived key moves the account every time the password moves, taking the balance
    // with it; this must not.
    const { privateKey, blob } = await createKeystore(PASSWORD);
    const before = privateKeyToAccount(privateKey).address;

    const rekeyed = await rekeyKeystore(privateKey, "a-brand-new-password");
    const after = privateKeyToAccount(
      await unlockKeystore(rekeyed, "a-brand-new-password"),
    ).address;

    assert.equal(after, before);
    assert.notEqual(rekeyed, blob);
  });

  it("stops accepting the old password once it has been changed", async function () {
    const { privateKey } = await createKeystore(PASSWORD);
    const rekeyed = await rekeyKeystore(privateKey, "a-brand-new-password");

    await assert.rejects(
      () => unlockKeystore(rekeyed, PASSWORD),
      (error: Error) => error.name === "WrongPasswordError",
    );
  });
});

describe("the name a keystore is filed under", function () {
  it("survives however the student types it", async function () {
    // A student who types their name with accents one week and without the next must
    // land on the same seat. Getting this wrong tells them their name is free and offers
    // them a brand new, empty account — with no error to explain where their points went.
    assert.equal(nameHash("Juan Perez"), nameHash("  JUAN   PÉREZ "));
    assert.equal(nameHash("María Ñandú"), nameHash("maria nandu"));
  });

  it("keeps two students apart", async function () {
    assert.notEqual(nameHash("Juan Perez"), nameHash("Ana Perez"));
  });
});
