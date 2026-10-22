import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";

const UINT32_MAX = 4_294_967_295;

describe("ClassToken reward catalog", async function () {
  const { viem, networkHelpers } = await network.create();
  const [teacher, stranger] = await viem.getWalletClients();

  async function deployClass() {
    const token = await viem.deployContract("ClassToken", [
      "Class",
      "CCL",
      1000n,
      teacher.account.address,
    ]);
    await token.write.setStudent(["ana", teacher.account.address]);
    return token;
  }

  async function order(
    token: Awaited<ReturnType<typeof deployClass>>,
    rewardId: bigint,
    ids: bigint[] = [],
    ttl = 900n,
  ) {
    return token.write.createOrder([rewardId, "ana", "", ttl, ids]);
  }

  describe("catalog management", function () {
    it("creates a reward and reads it back with stored values", async function () {
      const token = await deployClass();
      await viem.assertions.emitWithArgs(
        token.write.createReward(["Sticker", 5n, 3]),
        token,
        "RewardCreated",
        [0n, "Sticker", 5n, 3],
      );

      assert.equal(await token.read.rewardCount(), 1n);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.rewardName, "Sticker");
      assert.equal(reward.price, 5n);
      assert.equal(reward.available, 3);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.redeemed, 0);
      assert.equal(reward.active, true);
      assert.equal(await token.read.availableOf([0n]), 3);
    });

    it("rejects a zero price and an empty name", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.write.createReward(["Sticker", 0n, 3]),
        token,
        "InvalidPrice",
      );
      await viem.assertions.revertWithCustomError(
        token.write.createReward(["", 5n, 3]),
        token,
        "InvalidName",
      );
    });

    it("bounds the reward name to 1-64 bytes on create and update", async function () {
      const token = await deployClass();
      await token.write.createReward(["n".repeat(64), 5n, 3]);
      await viem.assertions.revertWithCustomError(
        token.write.createReward(["n".repeat(65), 5n, 3]),
        token,
        "InvalidName",
      );
      await token.write.updateReward([0n, "n".repeat(64), 5n, true]);
      await viem.assertions.revertWithCustomError(
        token.write.updateReward([0n, "n".repeat(65), 5n, true]),
        token,
        "InvalidName",
      );
      await viem.assertions.revertWithCustomError(
        token.write.updateReward([0n, "", 5n, true]),
        token,
        "InvalidName",
      );
    });

    it("paginates getRewards, clamps and caps count at 50", async function () {
      const token = await deployClass();
      for (let i = 0; i < 52; i++) await token.write.createReward([`r${i}`, 1n, 1]);

      assert.equal((await token.read.getRewards([0n, 1000n])).length, 50);
      const tail = await token.read.getRewards([50n, 1000n]);
      assert.deepEqual(
        tail.map((r) => r.rewardName),
        ["r50", "r51"],
      );
      const mid = await token.read.getRewards([2n, 3n]);
      assert.deepEqual(
        mid.map((r) => r.rewardName),
        ["r2", "r3", "r4"],
      );
      assert.equal((await token.read.getRewards([52n, 5n])).length, 0);
      assert.equal((await token.read.getRewards([99n, 5n])).length, 0);
    });

    it("updates name, price and active without touching stock", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await viem.assertions.emitWithArgs(
        token.write.updateReward([0n, "Pencil", 8n, false]),
        token,
        "RewardUpdated",
        [0n, "Pencil", 8n, false],
      );

      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.rewardName, "Pencil");
      assert.equal(reward.price, 8n);
      assert.equal(reward.active, false);
      assert.equal(reward.available, 3);
    });

    it("reverts on an unknown reward", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.write.updateReward([0n, "x", 1n, true]),
        token,
        "RewardNotFound",
      );
      await viem.assertions.revertWithCustomError(
        token.read.availableOf([0n]),
        token,
        "RewardNotFound",
      );
      await viem.assertions.revertWithCustomError(
        token.write.restock([0n, 1]),
        token,
        "RewardNotFound",
      );
    });

    it("only the owner changes the catalog", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      const as = { account: stranger.account };

      await viem.assertions.revertWithCustomError(
        token.write.createReward(["x", 1n, 1], as),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.updateReward([0n, "x", 1n, true], as),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.restock([0n, 1], as),
        token,
        "NotOwner",
      );
    });
  });

  describe("restock", function () {
    it("adds a delta and leaves reservations untouched", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await order(token, 0n);
      await order(token, 0n); // stock 3, 2 reserved -> available 1

      await viem.assertions.emitWithArgs(
        token.write.restock([0n, 5]),
        token,
        "RewardRestocked",
        [0n, 5],
      );

      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 6);
      assert.equal(reward.reserved, 2);
    });

    it("is overflow-checked", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, UINT32_MAX]);
      await assert.rejects(token.write.restock([0n, 1]), /0x11|overflow/i);
    });

    it("rejects a zero delta", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await viem.assertions.revertWithCustomError(
        token.write.restock([0n, 0]),
        token,
        "InvalidAmount",
      );
    });
  });

  describe("reservation", function () {
    it("reserves stock when an order is created", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await order(token, 0n);

      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 1);
      assert.equal(reward.reserved, 1);
    });

    it("reverts OutOfStock while a pending order is not expired", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await order(token, 0n);

      await viem.assertions.revertWithCustomError(order(token, 0n), token, "OutOfStock");
    });

    it("rejects an inactive reward", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await token.write.updateReward([0n, "Sticker", 5n, false]);

      await viem.assertions.revertWithCustomError(order(token, 0n), token, "RewardInactive");
    });

    it("keeps the order amount when the price changes afterwards", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await order(token, 0n);
      await token.write.updateReward([0n, "Sticker", 8n, true]);
      await order(token, 0n);

      const [first, second] = await token.read.getOrders([0n, 10n]);
      assert.equal(first.amount, 5n);
      assert.equal(second.amount, 8n);
    });

    it("release is saturating at uint32 max", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, UINT32_MAX]);
      await order(token, 0n, [], 60n); // available max-1, reserved 1
      await token.write.restock([0n, 1]); // available max, reserved 1

      await networkHelpers.time.increase(61);
      await token.write.expireOrders([[0n]]); // must not overflow

      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, UINT32_MAX);
      assert.equal(reward.reserved, 0);
    });

    it("availableOf and getRewards return stored values, not effective stock", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await order(token, 0n, [], 60n);
      await networkHelpers.time.increase(61);

      assert.equal(await token.read.availableOf([0n]), 0);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 0);
      assert.equal(reward.reserved, 1);
    });
  });
});
