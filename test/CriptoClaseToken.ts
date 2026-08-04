import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress } from "viem";

const MAX_SUPPLY = 1000n;

describe("CriptoClaseToken", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent] = await viem.getWalletClients();

  async function deployToken(maxSupply: bigint = MAX_SUPPLY) {
    return viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      maxSupply,
    ]);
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
  });

  describe("participation rewards", function () {
    it("credits the student when the teacher rewards a participation", async function () {
      const token = await deployToken();

      await token.write.rewardParticipation([student.account.address, 1n]);

      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
      assert.equal(await token.read.totalSupply(), 1n);
    });

    it("records every reward as an event so the class history stays auditable", async function () {
      const token = await deployToken();

      await viem.assertions.emitWithArgs(
        token.write.rewardParticipation([student.account.address, 3n]),
        token,
        "ParticipationRewarded",
        [getAddress(student.account.address), 3n],
      );
    });

    it("rejects anyone other than the teacher", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([student.account.address, 1n], {
          account: student.account,
        }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });

    it("rejects a reward of zero tokens", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([student.account.address, 0n]),
        token,
        "RewardAmountMustBePositive",
      );
    });

    it("never mints beyond the maximum supply", async function () {
      const token = await deployToken(10n);

      await token.write.rewardParticipation([student.account.address, 10n]);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([student.account.address, 1n]),
        token,
        "ERC20ExceededCap",
      );
    });
  });

  describe("transfer policy", function () {
    async function deployWithRewardedStudent() {
      const token = await deployToken();
      await token.write.rewardParticipation([student.account.address, 5n]);
      return token;
    }

    it("lets the teacher hand tokens to a student", async function () {
      const token = await deployToken();
      await token.write.rewardParticipation([teacher.account.address, 5n]);

      await token.write.transfer([student.account.address, 2n]);

      assert.equal(await token.read.balanceOf([student.account.address]), 2n);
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
});
