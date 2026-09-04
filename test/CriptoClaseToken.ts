import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, toHex } from "viem";

const MAX_SUPPLY = 1000n;
const CLASS_NAME = "3ro B - Matematica";
const CLASS_CAP = 500n;
const BLOB = toHex(toBytes("encrypted-key-blob-v1"));
const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));
const TEACHER_NAME = "Ana Docente";

/// Hashes a name the way the front end would: this contract never looks inside the
/// hash, so any deterministic digest works for the test's purposes.
function nameHash(name: string) {
  return keccak256(toBytes(name));
}

describe("CriptoClaseToken", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent, newTeacher] =
    await viem.getWalletClients();

  async function deployToken(maxSupply: bigint = MAX_SUPPLY) {
    const token = await viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      maxSupply,
    ]);
    // The deployer is the admin; enabling one invite code is what lets a teacher open a class.
    await token.write.setClassCode([CODE_HASH, true]);
    return token;
  }

  /// A token with one open class whose cap comfortably exceeds `maxSupply`, so tests
  /// that push toward the *global* ceiling never trip the per-class one first. The first
  /// signer opens it with the invite code, so it is both the admin and this class's teacher.
  async function deployWithClass(
    maxSupply: bigint = MAX_SUPPLY,
    classCap: bigint = CLASS_CAP,
  ) {
    const token = await deployToken(maxSupply);
    await token.write.createClass([
      CLASS_NAME,
      classCap,
      CODE,
      keccak256(toBytes(CLASS_NAME)),
      nameHash(TEACHER_NAME),
      TEACHER_NAME,
      BLOB,
    ]);
    return token;
  }

  async function enroll(token: any, account: any, label: string) {
    await token.write.enroll([0n, nameHash(label), label, BLOB], {
      account,
    });
  }

  describe("token metadata", function () {
    it("exposes the token metadata defined in the CCL model", async function () {
      const token = await deployToken();

      assert.equal(await token.read.name(), "CriptoClase");
      assert.equal(await token.read.symbol(), "CCL");
    });

    it("is indivisible, so a fraction of a participation cannot be represented", async function () {
      const token = await deployToken();

      assert.equal(await token.read.decimals(), 0);
    });

    it("starts with no tokens in circulation", async function () {
      const token = await deployToken();

      assert.equal(await token.read.totalSupply(), 0n);
    });

    it("assigns contract ownership to the teacher", async function () {
      const token = await deployToken();

      assert.equal(
        getAddress(await token.read.owner()),
        getAddress(teacher.account.address),
      );
    });
  });

  describe("maximum supply", function () {
    it("locks the maximum supply chosen at deployment", async function () {
      const token = await deployToken(500n);

      assert.equal(await token.read.cap(), 500n);
    });

    it("refuses to deploy without a maximum supply", async function () {
      await assert.rejects(deployToken(0n), /ERC20InvalidCap/);
    });

    it("sits above every per-class cap: exhausting it reverts even when the class still has room", async function () {
      // Global ceiling of 10, but the class itself could issue up to 1000 — so hitting
      // this revert proves it is the *global* cap, not the class's, that stopped the mint.
      const token = await deployWithClass(10n, 1000n);
      await enroll(token, student.account, "Juan Perez");

      await token.write.rewardParticipation([0n, student.account.address, 10n]);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n]),
        token,
        "ERC20ExceededCap",
      );
    });
  });

  describe("participation rewards", function () {
    it("credits the student when the teacher rewards a participation", async function () {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");

      await token.write.rewardParticipation([0n, student.account.address, 1n]);

      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
      assert.equal(await token.read.totalSupply(), 1n);
    });

    it("records every reward as an event so the class history stays auditable", async function () {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");

      await viem.assertions.emitWithArgs(
        token.write.rewardParticipation([0n, student.account.address, 3n]),
        token,
        "ParticipationRewarded",
        [0n, getAddress(student.account.address), 3n],
      );
    });

    it("rejects anyone other than the teacher", async function () {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n], {
          account: student.account,
        }),
        token,
        "NotClassTeacher",
      );
    });

    it("rejects a reward of zero tokens", async function () {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 0n]),
        token,
        "RewardAmountMustBePositive",
      );
    });

    it("rejects a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([99n, student.account.address, 1n]),
        token,
        "ClassNotFound",
      );
    });

    it("refuses to reward an address that never took a seat on this class's roster", async function () {
      const token = await deployWithClass();
      // Never enrolled — the teacher cannot mint to a stranger, only to a known student.

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n]),
        token,
        "NotEnrolled",
      );
    });
  });

  describe("transfer policy", function () {
    /// Funds the teacher's own address so it has something to hand a student. Minting
    /// only ever credits an enrolled address, so even the teacher must take a seat to
    /// receive tokens directly — a deliberate consequence of the enrolment model, not
    /// a special case carved out for them.
    async function deployWithFundedTeacher() {
      const token = await deployWithClass();
      await enroll(token, teacher.account, "Teacher Demo");
      await token.write.rewardParticipation([0n, teacher.account.address, 5n]);
      return token;
    }

    async function deployWithRewardedStudent() {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");
      await token.write.rewardParticipation([0n, student.account.address, 5n]);
      return token;
    }

    it("lets the teacher hand tokens to a student", async function () {
      const token = await deployWithFundedTeacher();

      // The recipient need not be enrolled anywhere: transfer() only enforces that one
      // side of the movement is the teacher, not that the other side holds a seat.
      await token.write.transfer([otherStudent.account.address, 2n]);

      assert.equal(
        await token.read.balanceOf([otherStudent.account.address]),
        2n,
      );
    });

    it("lets a student send tokens back to the teacher", async function () {
      const token = await deployWithRewardedStudent();

      await token.write.transfer([teacher.account.address, 2n], {
        account: student.account,
      });

      assert.equal(await token.read.balanceOf([teacher.account.address]), 2n);
      assert.equal(await token.read.balanceOf([student.account.address]), 3n);
    });

    it("blocks a student from transferring tokens to another student", async function () {
      const token = await deployWithRewardedStudent();

      await viem.assertions.revertWithCustomError(
        token.write.transfer([otherStudent.account.address, 1n], {
          account: student.account,
        }),
        token,
        "PeerTransferNotAllowed",
      );
    });

    it("blocks the same peer transfer when it is routed through an allowance", async function () {
      const token = await deployWithRewardedStudent();

      await token.write.approve([otherStudent.account.address, 5n], {
        account: student.account,
      });

      await viem.assertions.revertWithCustomError(
        token.write.transferFrom(
          [student.account.address, otherStudent.account.address, 1n],
          { account: otherStudent.account },
        ),
        token,
        "PeerTransferNotAllowed",
      );
    });
  });

  describe("administering the deployment", function () {
    // Ownership is the ADMIN role now, not a teacher: it governs which invite codes are
    // enabled, and nothing about any class. Handover stays two-step so a mistyped address
    // cannot orphan it.
    it("does not change the admin until the new one accepts", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);

      assert.equal(
        await token.read.owner(),
        getAddress(teacher.account.address),
      );
      assert.equal(
        await token.read.pendingOwner(),
        getAddress(newTeacher.account.address),
      );
    });

    it("only lets the nominated admin accept", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);

      await viem.assertions.revertWithCustomError(
        token.write.acceptOwnership({ account: student.account }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });

    it("hands over the invite codes once the new admin accepts", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);
      await token.write.acceptOwnership({ account: newTeacher.account });

      assert.equal(
        await token.read.owner(),
        getAddress(newTeacher.account.address),
      );

      // The old admin can no longer enable codes; the new one can.
      await viem.assertions.revertWithCustomError(
        token.write.setClassCode([nameHash("another-code"), true]),
        token,
        "OwnableUnauthorizedAccount",
      );

      await token.write.setClassCode([nameHash("another-code"), true], {
        account: newTeacher.account,
      });
      assert.equal(
        await token.read.isClassCodeEnabled([nameHash("another-code")]),
        true,
      );
    });

    it("does not move class teaching with the admin role", async function () {
      const token = await deployWithClass();
      await enroll(token, student.account, "Juan Perez");

      await token.write.transferOwnership([newTeacher.account.address]);
      await token.write.acceptOwnership({ account: newTeacher.account });

      // The teacher who opened the class still runs it; the new admin has no say there.
      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n], {
          account: newTeacher.account,
        }),
        token,
        "NotClassTeacher",
      );

      await token.write.rewardParticipation([0n, student.account.address, 1n]);
      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });
  });
});
