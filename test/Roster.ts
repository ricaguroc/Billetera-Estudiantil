import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, zeroAddress } from "viem";

describe("ClassToken roster", async function () {
  const { viem } = await network.create();
  const [teacher, w1, w2, w3] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  async function deployClass() {
    return viem.deployContract("ClassToken", [
      "Class",
      "CCL",
      1000n,
      teacher.account.address,
    ]);
  }

  it("links a label to a wallet and resolves it both ways", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);

    assert.equal(await token.read.studentCount(), 1n);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    const [entry] = await token.read.getStudents([0n, 10n]);
    assert.equal(entry.label, "ana");
    assert.equal(entry.wallet, getAddress(w1.account.address));
  });

  it("emits StudentSet", async function () {
    const token = await deployClass();
    await viem.assertions.emitWithArgs(
      token.write.setStudent(["ana", w1.account.address]),
      token,
      "StudentSet",
      ["ana", getAddress(w1.account.address)],
    );
  });

  it("relinking clears the old wallet's reverse entry", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.setStudent(["ana", w2.account.address]);

    assert.equal(await token.read.labelOfWallet([w1.account.address]), "");
    assert.equal(await token.read.labelOfWallet([w2.account.address]), "ana");
    assert.equal(await token.read.studentCount(), 1n);
  });

  it("unlinks with wallet zero and frees the old wallet", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.setStudent(["ana", zeroAddress]);

    const [entry] = await token.read.getStudents([0n, 10n]);
    assert.equal(entry.wallet, zeroAddress);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "");

    await token.write.setStudent(["ben", w1.account.address]);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ben");
  });

  it("rejects a wallet already linked to another label", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);

    await viem.assertions.revertWithCustomError(
      token.write.setStudent(["ben", w1.account.address]),
      token,
      "WalletAlreadyLinked",
    );
  });

  it("treats the same wallet on the same label as a no-op", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);

    const hash = await token.write.setStudent(["ana", w1.account.address]);
    const receipt = await publicClient.getTransactionReceipt({ hash });

    assert.equal(receipt.status, "success");
    assert.equal(receipt.logs.length, 0);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    assert.equal(await token.read.studentCount(), 1n);
  });

  it("bounds labels to 1-32 bytes", async function () {
    const token = await deployClass();

    await viem.assertions.revertWithCustomError(
      token.write.setStudent(["", w1.account.address]),
      token,
      "InvalidLabel",
    );
    await viem.assertions.revertWithCustomError(
      token.write.setStudent(["a".repeat(33), w1.account.address]),
      token,
      "InvalidLabel",
    );
    await token.write.setStudent(["a".repeat(32), w1.account.address]);
    await token.write.setStudent(["b", w2.account.address]);
    assert.equal(await token.read.studentCount(), 2n);
  });

  it("does not normalize case: differently-cased labels are distinct", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.setStudent(["Ana", w2.account.address]);

    assert.equal(await token.read.studentCount(), 2n);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    assert.equal(await token.read.labelOfWallet([w2.account.address]), "Ana");
  });

  it("paginates and clamps to the end of the list", async function () {
    const token = await deployClass();
    await token.write.setStudent(["a", w1.account.address]);
    await token.write.setStudent(["b", w2.account.address]);
    await token.write.setStudent(["c", w3.account.address]);

    const page = await token.read.getStudents([1n, 10n]);
    assert.deepEqual(page.map((s) => s.label), ["b", "c"]);
    assert.deepEqual((await token.read.getStudents([0n, 2n])).map((s) => s.label), ["a", "b"]);
    assert.equal((await token.read.getStudents([5n, 3n])).length, 0);
  });

  it("returns an empty label for an unlinked wallet", async function () {
    const token = await deployClass();
    assert.equal(await token.read.labelOfWallet([w3.account.address]), "");
  });

  it("treats unlinking an already-unlinked label as a silent no-op", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", zeroAddress]);

    const hash = await token.write.setStudent(["ana", zeroAddress]);
    const receipt = await publicClient.getTransactionReceipt({ hash });

    assert.equal(receipt.logs.length, 0);
    assert.equal(await token.read.studentCount(), 1n);
  });

  it("stores a new label with wallet zero and emits StudentSet", async function () {
    const token = await deployClass();
    await viem.assertions.emitWithArgs(
      token.write.setStudent(["ana", zeroAddress]),
      token,
      "StudentSet",
      ["ana", zeroAddress],
    );

    assert.equal(await token.read.studentCount(), 1n);
    const [entry] = await token.read.getStudents([0n, 1n]);
    assert.equal(entry.label, "ana");
    assert.equal(entry.wallet, zeroAddress);
  });

  it("emits StudentSet with wallet zero on unlink", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);

    await viem.assertions.emitWithArgs(
      token.write.setStudent(["ana", zeroAddress]),
      token,
      "StudentSet",
      ["ana", zeroAddress],
    );
  });

  it("relinking to a wallet owned by another label reverts and leaves state intact", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.setStudent(["ben", w2.account.address]);

    await viem.assertions.revertWithCustomError(
      token.write.setStudent(["ana", w2.account.address]),
      token,
      "WalletAlreadyLinked",
    );

    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    assert.equal(await token.read.labelOfWallet([w2.account.address]), "ben");
    const page = await token.read.getStudents([0n, 10n]);
    assert.equal(page[0].wallet, getAddress(w1.account.address));
  });

  it("supports A to B to A and unlink then relink to the same wallet", async function () {
    const token = await deployClass();
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.setStudent(["ana", w2.account.address]);
    await token.write.setStudent(["ana", w1.account.address]);

    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    assert.equal(await token.read.labelOfWallet([w2.account.address]), "");

    await token.write.setStudent(["ana", zeroAddress]);
    await token.write.setStudent(["ana", w1.account.address]);
    assert.equal(await token.read.labelOfWallet([w1.account.address]), "ana");
    assert.equal(await token.read.studentCount(), 1n);
  });

  it("measures labels in bytes: 17 two-byte characters (34 bytes) revert", async function () {
    const token = await deployClass();
    await viem.assertions.revertWithCustomError(
      token.write.setStudent(["ñ".repeat(17), w1.account.address]),
      token,
      "InvalidLabel",
    );
    await token.write.setStudent(["ñ".repeat(16), w1.account.address]);
  });
});
