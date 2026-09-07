import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, toHex } from "viem";

const MAX_SUPPLY = 1000n;
const BLOB = toHex(toBytes("encrypted-key-blob-v1"));
const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));
const TEACHER_NAME = "Ana Docente";

const PENDING = 0;
const FULFILLED = 1;

function nameHash(name: string) {
  return keccak256(toBytes(name));
}

describe("CriptoClaseToken reward shop", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent] = await viem.getWalletClients();

  async function deployToken() {
    const token = await viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      MAX_SUPPLY,
    ]);
    // The deployer is the admin; enabling one invite code lets a teacher open a class.
    await token.write.setClassCode([CODE_HASH, true]);
    return token;
  }

  async function deployWithClass(cap: bigint = 100n) {
    const token = await deployToken();
    await token.write.createClass(["3ro B - Matematica", cap, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
    return token;
  }

  async function enroll(
    token: any,
    classId: bigint,
    account: any,
    label: string,
  ) {
    await token.write.enroll([classId, nameHash(label), label, BLOB], {
      account,
    });
  }

  /// A class with one reward on the shelf ("Bonus", 10 CCL, 2 in stock) and an
  /// enrolled student holding enough CCL to afford it.
  async function deployWithStockedShop() {
    const token = await deployWithClass();
    await enroll(token, 0n, student.account, "Juan Perez");
    await token.write.createReward([0n, "Bonus", 10n, 2n]);
    await token.write.rewardParticipation([0n, student.account.address, 10n]);
    return token;
  }

  describe("reward catalog", function () {
    it("puts a reward created by the teacher on the shelf", async function () {
      const token = await deployWithClass();

      await token.write.createReward([0n, "Extra material", 5n, 3n]);

      assert.equal(await token.read.rewardCount(), 1n);

      const reward = await token.read.getReward([0n]);
      assert.equal(reward.classId, 0n);
      assert.equal(reward.name, "Extra material");
      assert.equal(reward.cost, 5n);
      assert.equal(reward.stock, 3n);
      assert.equal(reward.active, true);
    });

    it("announces every new reward, tagged with the class it belongs to", async function () {
      const token = await deployWithClass();

      await viem.assertions.emitWithArgs(
        token.write.createReward([0n, "Extra material", 5n, 3n]),
        token,
        "RewardCreated",
        [0n, 0n, "Extra material", 5n, 3n],
      );
    });

    it("only lets the teacher stock the shop", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([0n, "Extra material", 5n, 3n], {
          account: student.account,
        }),
        token,
        "NotClassTeacher",
      );
    });

    it("rejects a reward with no name", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([0n, "", 5n, 3n]),
        token,
        "RewardNameRequired",
      );
    });

    it("rejects a free reward", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([0n, "Extra material", 0n, 3n]),
        token,
        "RewardCostMustBePositive",
      );
    });

    it("rejects a reward with no stock", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([0n, "Extra material", 5n, 0n]),
        token,
        "RewardStockMustBePositive",
      );
    });

    it("rejects a reward for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([99n, "Extra material", 5n, 3n]),
        token,
        "ClassNotFound",
      );
    });

    it("lets the teacher retire a reward without erasing its history", async function () {
      const token = await deployWithClass();
      await token.write.createReward([0n, "Extra material", 5n, 3n]);

      await token.write.setRewardActive([0n, false]);

      const reward = await token.read.getReward([0n]);
      assert.equal(reward.active, false);
      assert.equal(reward.name, "Extra material");
    });

    it("only lets the teacher retire a reward", async function () {
      const token = await deployWithClass();
      await token.write.createReward([0n, "Extra material", 5n, 3n]);

      await viem.assertions.revertWithCustomError(
        token.write.setRewardActive([0n, false], { account: student.account }),
        token,
        "NotClassTeacher",
      );
    });

    it("rejects retiring a reward that does not exist", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.setRewardActive([99n, false]),
        token,
        "RewardNotFound",
      );
    });
  });

  describe("redeeming a reward", function () {
    it("returns the tokens to the teacher instead of burning them", async function () {
      const token = await deployWithStockedShop();

      await token.write.redeem([0n], { account: student.account });

      // The class was opened with 100 CCL (deployWithClass's default cap/initial
      // supply); the 10 the student spends here come straight back to the teacher,
      // so total supply never moves.
      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
      assert.equal(await token.read.balanceOf([teacher.account.address]), 100n);
      assert.equal(await token.read.totalSupply(), 100n);
    });

    it("records who redeemed what, tagged with the reward's class, pending the teacher's delivery", async function () {
      const token = await deployWithStockedShop();

      await token.write.redeem([0n], { account: student.account });

      assert.equal(await token.read.redemptionCount(), 1n);

      const redemption = await token.read.getRedemption([0n]);
      assert.equal(redemption.classId, 0n);
      assert.equal(
        getAddress(redemption.student),
        getAddress(student.account.address),
      );
      assert.equal(redemption.rewardId, 0n);
      assert.equal(redemption.cost, 10n);
      assert.equal(redemption.status, PENDING);
    });

    it("takes the redeemed item off the shelf", async function () {
      const token = await deployWithStockedShop();

      await token.write.redeem([0n], { account: student.account });

      const reward = await token.read.getReward([0n]);
      assert.equal(reward.stock, 1n);
    });

    it("announces the redemption with the reward that was chosen", async function () {
      const token = await deployWithStockedShop();

      await viem.assertions.emitWithArgs(
        token.write.redeem([0n], { account: student.account }),
        token,
        "RewardRedeemed",
        [0n, getAddress(student.account.address), 0n, 10n],
      );
    });

    it("rejects a reward that does not exist", async function () {
      const token = await deployWithStockedShop();

      await viem.assertions.revertWithCustomError(
        token.write.redeem([99n], { account: student.account }),
        token,
        "RewardNotFound",
      );
    });

    it("rejects a reward the teacher retired", async function () {
      const token = await deployWithStockedShop();
      await token.write.setRewardActive([0n, false]);

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: student.account }),
        token,
        "RewardNotAvailable",
      );
    });

    it("rejects a reward once the stock runs out", async function () {
      const token = await deployWithClass();
      await enroll(token, 0n, student.account, "Juan Perez");
      await token.write.createReward([0n, "Bonus", 10n, 1n]);
      await token.write.rewardParticipation([0n, student.account.address, 20n]);

      await token.write.redeem([0n], { account: student.account });

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: student.account }),
        token,
        "RewardOutOfStock",
      );
    });

    it("rejects a student who has not earned enough participations", async function () {
      const token = await deployWithClass();
      await enroll(token, 0n, student.account, "Juan Perez");
      await token.write.createReward([0n, "Bonus", 10n, 2n]);
      await token.write.rewardParticipation([0n, student.account.address, 9n]);

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: student.account }),
        token,
        "ERC20InsufficientBalance",
      );
    });

    it("blocks a student enrolled in a different class from spending on this one's rewards", async function () {
      // The heart of per-class isolation: a balance earned in one course must not buy a
      // prize in another. Funding the student in their own class first proves the block
      // is genuinely about enrolment, not a disguised insufficient-balance failure.
      const token = await deployToken();
      await token.write.createClass(["Class A", 100n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 100n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 1n, otherStudent.account, "Ana Gomez");
      await token.write.rewardParticipation([
        1n,
        otherStudent.account.address,
        20n,
      ]);
      await token.write.createReward([0n, "Class A Prize", 5n, 1n]);

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: otherStudent.account }),
        token,
        "NotEnrolled",
      );
    });
  });

  describe("fulfilling a redemption", function () {
    async function deployWithPendingRedemption() {
      const token = await deployWithStockedShop();
      await token.write.redeem([0n], { account: student.account });
      return token;
    }

    it("closes the redemption once the teacher delivers the prize", async function () {
      const token = await deployWithPendingRedemption();

      await token.write.fulfillRedemption([0n]);

      const redemption = await token.read.getRedemption([0n]);
      assert.equal(redemption.status, FULFILLED);
    });

    it("announces the delivery so the student can prove it happened", async function () {
      const token = await deployWithPendingRedemption();

      await viem.assertions.emitWithArgs(
        token.write.fulfillRedemption([0n]),
        token,
        "RedemptionFulfilled",
        [0n, getAddress(student.account.address)],
      );
    });

    it("only lets the teacher confirm a delivery", async function () {
      const token = await deployWithPendingRedemption();

      await viem.assertions.revertWithCustomError(
        token.write.fulfillRedemption([0n], { account: student.account }),
        token,
        "NotClassTeacher",
      );
    });

    it("cannot deliver the same redemption twice", async function () {
      const token = await deployWithPendingRedemption();
      await token.write.fulfillRedemption([0n]);

      await viem.assertions.revertWithCustomError(
        token.write.fulfillRedemption([0n]),
        token,
        "RedemptionAlreadyFulfilled",
      );
    });

    it("rejects a redemption that does not exist", async function () {
      const token = await deployWithPendingRedemption();

      await viem.assertions.revertWithCustomError(
        token.write.fulfillRedemption([99n]),
        token,
        "RedemptionNotFound",
      );
    });
  });

  describe("per-class views", function () {
    it("returns only a class's own rewards, with ids matching the returned structs", async function () {
      const token = await deployToken();
      await token.write.createClass(["Class A", 100n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 100n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createReward([0n, "A Prize", 5n, 1n]); // rewardId 0
      await token.write.createReward([1n, "B Prize", 5n, 1n]); // rewardId 1
      await token.write.createReward([0n, "Another A Prize", 5n, 1n]); // rewardId 2

      const [ids, rewards] = await token.read.getRewards([0n]);

      assert.deepEqual(ids, [0n, 2n]);
      assert.equal(rewards.length, 2);
      assert.equal(rewards[0].name, "A Prize");
      assert.equal(rewards[1].name, "Another A Prize");
      assert.ok(rewards.every((reward: { classId: bigint }) => reward.classId === 0n));
    });

    it("returns only a class's own redemptions, with ids matching the returned structs", async function () {
      const token = await deployToken();
      await token.write.createClass(["Class A", 100n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 100n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 0n, student.account, "Juan Perez");
      await enroll(token, 1n, otherStudent.account, "Ana Gomez");
      await token.write.createReward([0n, "A Prize", 5n, 5n]); // rewardId 0
      await token.write.createReward([1n, "B Prize", 5n, 5n]); // rewardId 1
      await token.write.rewardParticipation([0n, student.account.address, 10n]);
      await token.write.rewardParticipation([
        1n,
        otherStudent.account.address,
        10n,
      ]);

      await token.write.redeem([0n], { account: student.account }); // redemptionId 0, class A
      await token.write.redeem([1n], { account: otherStudent.account }); // redemptionId 1, class B
      await token.write.redeem([0n], { account: student.account }); // redemptionId 2, class A

      const [ids, redemptions] = await token.read.getRedemptions([0n]);

      assert.deepEqual(ids, [0n, 2n]);
      assert.equal(redemptions.length, 2);
      assert.ok(
        redemptions.every(
          (redemption: { classId: bigint }) => redemption.classId === 0n,
        ),
      );
    });
  });

  describe("the circular economy", function () {
    /// This is the property the whole redesign exists to create: CCL is no longer minted
    /// per participation and burned per redemption, so a reward-then-redeem round trip
    /// must leave total supply exactly where it started, with every coin accounted for
    /// between the teacher and the student throughout.
    it("returns the coins a student redeems, leaving total supply untouched", async function () {
      const token = await deployWithClass(100n);
      await enroll(token, 0n, student.account, "Juan Perez");
      await token.write.createReward([0n, "Bonus", 30n, 1n]);

      const totalSupply = await token.read.totalSupply();
      assert.equal(totalSupply, 100n);
      assert.equal(
        (await token.read.balanceOf([teacher.account.address])) +
          (await token.read.balanceOf([student.account.address])),
        100n,
      );

      await token.write.rewardParticipation([0n, student.account.address, 30n]);

      // Mid-flight: the coins moved from teacher to student, but the class's total
      // stayed exactly the same.
      assert.equal(await token.read.balanceOf([student.account.address]), 30n);
      assert.equal(await token.read.balanceOf([teacher.account.address]), 70n);
      assert.equal(await token.read.totalSupply(), totalSupply);

      await token.write.redeem([0n], { account: student.account });

      // The full circle: the same coins are back with the teacher, ready to fund the
      // next round of participations, and not a single one was created or destroyed.
      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
      assert.equal(await token.read.balanceOf([teacher.account.address]), 100n);
      assert.equal(await token.read.totalSupply(), totalSupply);
    });
  });
});
