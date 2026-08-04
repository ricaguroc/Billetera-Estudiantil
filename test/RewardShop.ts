import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress } from "viem";

const MAX_SUPPLY = 1000n;

const PENDING = 0;
const FULFILLED = 1;

describe("CriptoClaseToken reward shop", async function () {
  const { viem } = await network.create();
  const [teacher, student] = await viem.getWalletClients();

  async function deployToken() {
    return viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      MAX_SUPPLY,
    ]);
  }

  /// A token with one reward on the shelf ("Bonus", 10 CCL, 2 in stock) and a
  /// student holding enough CCL to afford it.
  async function deployWithStockedShop() {
    const token = await deployToken();
    await token.write.createReward(["Bonus", 10n, 2n]);
    await token.write.rewardParticipation([student.account.address, 10n]);
    return token;
  }

  describe("reward catalog", function () {
    it("puts a reward created by the teacher on the shelf", async function () {
      const token = await deployToken();

      await token.write.createReward(["Extra material", 5n, 3n]);

      assert.equal(await token.read.rewardCount(), 1n);

      const reward = await token.read.getReward([0n]);
      assert.equal(reward.name, "Extra material");
      assert.equal(reward.cost, 5n);
      assert.equal(reward.stock, 3n);
      assert.equal(reward.active, true);
    });

    it("announces every new reward so the shop can be listed off-chain", async function () {
      const token = await deployToken();

      await viem.assertions.emitWithArgs(
        token.write.createReward(["Extra material", 5n, 3n]),
        token,
        "RewardCreated",
        [0n, "Extra material", 5n, 3n],
      );
    });

    it("only lets the teacher stock the shop", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward(["Extra material", 5n, 3n], {
          account: student.account,
        }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });

    it("rejects a reward with no name", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward(["", 5n, 3n]),
        token,
        "RewardNameRequired",
      );
    });

    it("rejects a free reward", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward(["Extra material", 0n, 3n]),
        token,
        "RewardCostMustBePositive",
      );
    });

    it("rejects a reward with no stock", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward(["Extra material", 5n, 0n]),
        token,
        "RewardStockMustBePositive",
      );
    });

    it("lets the teacher retire a reward without erasing its history", async function () {
      const token = await deployToken();
      await token.write.createReward(["Extra material", 5n, 3n]);

      await token.write.setRewardActive([0n, false]);

      const reward = await token.read.getReward([0n]);
      assert.equal(reward.active, false);
      assert.equal(reward.name, "Extra material");
    });
  });

  describe("redeeming a reward", function () {
    it("burns the tokens the student pays with", async function () {
      const token = await deployWithStockedShop();

      await token.write.redeem([0n], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
      assert.equal(await token.read.totalSupply(), 0n);
      assert.equal(await token.read.balanceOf([teacher.account.address]), 0n);
    });

    it("records who redeemed what, pending the teacher's delivery", async function () {
      const token = await deployWithStockedShop();

      await token.write.redeem([0n], { account: student.account });

      assert.equal(await token.read.redemptionCount(), 1n);

      const redemption = await token.read.getRedemption([0n]);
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
      const token = await deployToken();
      await token.write.createReward(["Bonus", 10n, 1n]);
      await token.write.rewardParticipation([student.account.address, 20n]);

      await token.write.redeem([0n], { account: student.account });

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: student.account }),
        token,
        "RewardOutOfStock",
      );
    });

    it("rejects a student who has not earned enough participations", async function () {
      const token = await deployToken();
      await token.write.createReward(["Bonus", 10n, 2n]);
      await token.write.rewardParticipation([student.account.address, 9n]);

      await viem.assertions.revertWithCustomError(
        token.write.redeem([0n], { account: student.account }),
        token,
        "ERC20InsufficientBalance",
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
        "OwnableUnauthorizedAccount",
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
});
