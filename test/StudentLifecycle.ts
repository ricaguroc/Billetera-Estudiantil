import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import {
  createWalletClient,
  custom,
  keccak256,
  toBytes,
  toHex,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  createKeystore,
  nameHash,
  rekeyKeystore,
  unlockKeystore,
} from "@/lib/keystore";

/**
 * The seam between the browser's cryptography and the chain.
 *
 * `Keystore.ts` proves the encryption round-trips in memory, and `Enrollment.ts` proves the
 * contract stores and guards a blob — but both work with the other half stubbed out. The
 * contract tests publish the bytes of the string "encrypted-key-blob-v1", which no password
 * ever opens.
 *
 * Nothing in either suite would notice if a real ciphertext were mangled on its way through
 * `bytes`, or if the key that came back out could no longer sign. That is the failure this
 * covers: a student who enrolled successfully, and cannot transact afterwards.
 */
describe("a student's real encrypted key, end to end", async function () {
  // Explicitly the network configured in `hardhat.config.ts`, not an ad-hoc default:
  // only that one carries `initialBaseFeePerGas: 0`, and zero gas is a precondition of
  // everything below. A student account is born empty and nobody funds it.
  const connection = await network.create({ network: "hardhat" });
  const { viem } = connection;

  const [teacher] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  const PASSWORD = "primera-clave";
  const NEW_PASSWORD = "segunda-clave";
  const NAME = "Juan Perez";

  /**
   * A wallet client for a key that no dev account holds.
   *
   * Zero gas is what makes this possible at all: these accounts are born empty, exactly as
   * a student's is in the browser, and nobody funds them. The two zeroed fee fields mirror
   * `useTokenWrite.ts` — viem otherwise offers a 1 gwei tip that an empty account cannot
   * back, and the transaction fails before it is ever mined.
   */
  function walletFor(privateKey: Hex) {
    return createWalletClient({
      account: privateKeyToAccount(privateKey),
      chain: publicClient.chain,
      transport: custom(connection.provider),
    });
  }

  const FEES = { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n } as const;

  const CODE = "colegio-2026";
  const CODE_HASH = keccak256(toBytes(CODE));
  const TEACHER_NAME = "Ana Docente";
  // A dummy teacher keystore: this file exercises the *student's* real key, and the
  // teacher who opens the class is a funded dev account that never signs in by password.
  const TEACHER_BLOB = toHex(toBytes("teacher-blob-v1"));

  async function setUp() {
    const token = await viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      1000n,
    ]);
    await token.write.setClassCode([CODE_HASH, true]);
    await token.write.createClass([
      "3ro B - Matematica",
      100n,
      CODE,
      keccak256(toBytes("3ro B - Matematica")),
      nameHash(TEACHER_NAME),
      TEACHER_NAME,
      TEACHER_BLOB,
    ]);

    return token;
  }

  it("enrols with a key only the password can open, and that key can sign", async function () {
    const token = await setUp();
    const hash = nameHash(NAME);

    // The browser's half: a random key, encrypted under a password the student chose.
    const { privateKey, blob } = await createKeystore(PASSWORD);
    const student = walletFor(privateKey);

    await student.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "enroll",
      args: [0n, hash, NAME, blob],
      ...FEES,
    });

    // The seat is bound to the key inside the blob, not to whoever submitted it.
    const keystore = await token.read.getKeystore([0n, hash]);
    assert.equal(keystore.account, student.account.address);
    assert.equal(keystore.exists, true);

    // The whole point: the ciphertext survived the trip through `bytes` intact, and the
    // password still opens it on the far side.
    assert.equal(await unlockKeystore(keystore.blob, PASSWORD), privateKey);
  });

  it("lets the recovered key spend, exactly as the browser would", async function () {
    const token = await setUp();
    const hash = nameHash(NAME);

    const { privateKey, blob } = await createKeystore(PASSWORD);
    const enrolling = walletFor(privateKey);

    await enrolling.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "enroll",
      args: [0n, hash, NAME, blob],
      ...FEES,
    });

    await token.write.rewardParticipation([0n, enrolling.account.address, 10n]);
    await token.write.createReward([0n, "Saltear una tarea", 4n, 1n]);

    // Sign in the way the app does: read the blob back from the chain and decrypt it.
    // Nothing from the enrolment is reused — this is a fresh device.
    const stored = await token.read.getKeystore([0n, hash]);
    const returning = walletFor(await unlockKeystore(stored.blob, PASSWORD));

    assert.equal(returning.account.address, enrolling.account.address);

    await returning.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "redeem",
      args: [0n],
      ...FEES,
    });

    assert.equal(await token.read.balanceOf([returning.account.address]), 6n);

    const [, redemptions] = await token.read.getRedemptions([0n]);
    assert.equal(redemptions[0].student, returning.account.address);
  });

  it("changes the password without moving the account or the balance", async function () {
    const token = await setUp();
    const hash = nameHash(NAME);

    const { privateKey, blob } = await createKeystore(PASSWORD);
    const student = walletFor(privateKey);

    await student.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "enroll",
      args: [0n, hash, NAME, blob],
      ...FEES,
    });
    await token.write.rewardParticipation([0n, student.account.address, 7n]);

    // Re-encrypt the same key and republish it. This is what a derived key could never do.
    const rekeyed = await rekeyKeystore(privateKey, NEW_PASSWORD);
    await student.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "updateKeystore",
      args: [0n, hash, rekeyed],
      ...FEES,
    });

    const stored = await token.read.getKeystore([0n, hash]);
    const reopened = privateKeyToAccount(
      await unlockKeystore(stored.blob, NEW_PASSWORD),
    );

    assert.equal(stored.account, student.account.address);
    assert.equal(reopened.address, student.account.address);
    assert.equal(await token.read.balanceOf([reopened.address]), 7n);

    // And the old password is genuinely gone, not merely discouraged.
    await assert.rejects(
      () => unlockKeystore(stored.blob, PASSWORD),
      (error: Error) => error.name === "WrongPasswordError",
    );
  });

  it("lets a released name be claimed again, stranding the old balance", async function () {
    const token = await setUp();
    const hash = nameHash(NAME);

    const forgotten = await createKeystore(PASSWORD);
    const before = walletFor(forgotten.privateKey);

    await before.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "enroll",
      args: [0n, hash, NAME, forgotten.blob],
      ...FEES,
    });
    await token.write.rewardParticipation([0n, before.account.address, 5n]);

    // The password is lost. Nobody can decrypt the blob, so the teacher frees the name.
    await token.write.releaseSeat([0n, hash]);

    const fresh = await createKeystore("una-clave-nueva");
    const after = walletFor(fresh.privateKey);

    await after.writeContract({
      address: token.address,
      abi: token.abi,
      functionName: "enroll",
      args: [0n, hash, NAME, fresh.blob],
      ...FEES,
    });

    assert.notEqual(after.account.address, before.account.address);
    assert.equal(await token.read.isEnrolled([0n, after.account.address]), true);
    assert.equal(await token.read.balanceOf([after.account.address]), 0n);

    // The documented cost of the only recovery path there is: the old participations are
    // still on chain, in an account nobody can reach. The teacher has to grant them again.
    assert.equal(await token.read.balanceOf([before.account.address]), 5n);
  });
});
