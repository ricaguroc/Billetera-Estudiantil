import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import {
  encodeAbiParameters,
  getAddress,
  keccak256,
  parseAbiParameters,
  zeroAddress,
} from "viem";

// Slice 2a: order creation, expiry and views. Payment and settlement arrive in slice 2b.
const WAITING = 1;
const EXPIRED = 5;

describe("ClassToken orders (creation and expiry)", async function () {
  const { viem, networkHelpers } = await network.create();
  const [teacher, stranger, w1] = await viem.getWalletClients();

  async function deployClass() {
    const token = await viem.deployContract("ClassToken", [
      "Class",
      "CCL",
      1000n,
      teacher.account.address,
    ]);
    await token.write.setStudent(["ana", w1.account.address]);
    return token;
  }
  type Token = Awaited<ReturnType<typeof deployClass>>;

  const create = (token: Token, rewardId: bigint, ids: bigint[] = [], ttl = 900n) =>
    token.write.createOrder([rewardId, "ana", "", ttl, ids]);

  /** Creates an order with the shortest TTL and lets it lapse. */
  async function lapsedOrder(token: Token, rewardId: bigint) {
    await create(token, rewardId, [], 60n);
    await networkHelpers.time.increase(61);
  }

  async function statuses(token: Token) {
    const orders = await token.read.getOrders([0n, 50n]);
    return orders.map((o) => o.status);
  }

  describe("createOrder", function () {
    it("creates an order with label, note, snapshot amount and a unique address", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await token.write.createOrder([0n, "ana", "blue one", 900n, []]);
      await token.write.createOrder([0n, "ana", "", 900n, []]);

      assert.equal(await token.read.orderCount(), 2n);
      const [a, b] = await token.read.getOrders([0n, 10n]);
      assert.equal(a.id, 0n);
      assert.equal(a.status, WAITING);
      assert.equal(a.label, "ana");
      assert.equal(a.note, "blue one");
      assert.equal(a.amount, 5n);
      assert.equal(a.rewardId, 0);
      assert.equal(a.payer, zeroAddress);
      assert.equal(a.paidAt, 0n);
      assert.equal(a.refundableAt, 0n);
      assert.equal(a.mismatch, false);
      assert.equal(a.payerLabel, "");
      assert.equal(a.expiresAt - a.createdAt, 900n);
      assert.notEqual(a.orderAddress, b.orderAddress);
    });

    it("emits OrderCreated", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      const address = await token.read.orderAddressOf([0n]).catch(() => null);
      assert.equal(address, null); // not created yet

      const hash = await token.write.createOrder([0n, "ana", "", 900n, []]);
      const publicClient = await viem.getPublicClient();
      const receipt = await publicClient.getTransactionReceipt({ hash });
      const [order] = await token.read.getOrders([0n, 1n]);
      const events = await token.getEvents.OrderCreated(
        {},
        { fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber },
      );
      assert.equal(events.length, 1);
      assert.equal(events[0].args.id, 0n);
      assert.equal(events[0].args.orderAddr, order.orderAddress);
      assert.equal(events[0].args.rewardId, 0);
      assert.equal(events[0].args.amount, 5n);
      assert.equal(events[0].args.label, "ana");
      assert.equal(events[0].args.expiresAt, order.expiresAt);
    });

    it("derives the order address from keccak256(0xCC, class, id) and maps it back", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await create(token, 0n);
      await create(token, 0n);

      for (const id of [0n, 1n]) {
        const digest = keccak256(
          encodeAbiParameters(parseAbiParameters("bytes1, address, uint256"), [
            "0xcc",
            token.address,
            id,
          ]),
        );
        const expected = getAddress(`0x${digest.slice(-40)}`);
        const derived = await token.read.orderAddressOf([id]);
        assert.equal(derived, expected);
        assert.equal(await token.read.orderIdOf([derived]), id);
      }
    });

    it("reverts OrderNotFound for an unknown id or address", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.read.orderAddressOf([0n]),
        token,
        "OrderNotFound",
      );
      await viem.assertions.revertWithCustomError(
        token.read.orderIdOf([stranger.account.address]),
        token,
        "OrderNotFound",
      );
    });

    it("reverts UnknownLabel for a label not on the roster", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await viem.assertions.revertWithCustomError(
        token.write.createOrder([0n, "nobody", "", 900n, []]),
        token,
        "UnknownLabel",
      );
    });

    it("accepts an unlinked label (the label exists, the wallet is zero)", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await token.write.setStudent(["ana", zeroAddress]);
      await create(token, 0n);
      assert.equal(await token.read.orderCount(), 1n);
    });

    it("bounds the note to 140 bytes", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await token.write.createOrder([0n, "ana", "x".repeat(140), 900n, []]);
      await viem.assertions.revertWithCustomError(
        token.write.createOrder([0n, "ana", "x".repeat(141), 900n, []]),
        token,
        "NoteTooLong",
      );
    });

    it("bounds the TTL to 60 seconds - 30 days", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 5]);
      const day = 86_400n;
      await create(token, 0n, [], 60n);
      await create(token, 0n, [], 30n * day);
      await viem.assertions.revertWithCustomError(create(token, 0n, [], 59n), token, "InvalidTtl");
      await viem.assertions.revertWithCustomError(
        create(token, 0n, [], 30n * day + 1n),
        token,
        "InvalidTtl",
      );
    });

    it("reverts RewardNotFound for an unknown reward", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(create(token, 0n), token, "RewardNotFound");
    });

    it("only the owner creates orders", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await viem.assertions.revertWithCustomError(
        token.write.createOrder([0n, "ana", "", 900n, []], { account: stranger.account }),
        token,
        "NotOwner",
      );
    });
  });

  describe("createOrder expiredIds", function () {
    it("(a) empty ids with stock succeeds", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await create(token, 0n, []);
      assert.equal(await token.read.orderCount(), 1n);
    });

    it("(b) a valid expired id releases stock at 0 and creates the order in one tx", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);
      await viem.assertions.revertWithCustomError(create(token, 0n, []), token, "OutOfStock");

      const hash = await create(token, 0n, [0n]);
      const publicClient = await viem.getPublicClient();
      const receipt = await publicClient.getTransactionReceipt({ hash });
      const events = await token.getEvents.OrderExpired(
        {},
        { fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber },
      );
      assert.deepEqual(
        events.map((e) => e.args.id),
        [0n],
      );

      assert.deepEqual(await statuses(token), [EXPIRED, WAITING]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 0);
      assert.equal(reward.reserved, 1);
    });

    it("(c) a non-expired id reverts NotExpirable and changes nothing", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await create(token, 0n);

      await viem.assertions.revertWithCustomErrorWithArgs(
        create(token, 0n, [0n]),
        token,
        "NotExpirable",
        [0n],
      );
      assert.equal(await token.read.orderCount(), 1n);
      assert.deepEqual(await statuses(token), [WAITING]);
    });

    it("(d) an id from another reward reverts NotExpirable", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await token.write.createReward(["Pencil", 3n, 1]);
      await lapsedOrder(token, 1n); // expired order of reward 1

      await viem.assertions.revertWithCustomErrorWithArgs(
        create(token, 0n, [0n]),
        token,
        "NotExpirable",
        [0n],
      );
    });

    it("(e) a duplicate id is skipped the second time and releases only once", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);

      await create(token, 0n, [0n, 0n]);

      assert.deepEqual(await statuses(token), [EXPIRED, WAITING]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 0); // 1 released once, 1 reserved by the new order
      assert.equal(reward.reserved, 1);
    });

    it("(f) 51 ids revert TooManyIds", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      const ids = Array.from({ length: 51 }, (_, i) => BigInt(i));
      await viem.assertions.revertWithCustomError(create(token, 0n, ids), token, "TooManyIds");
    });

    it("(g) an already Expired id of the same reward is skipped without a second release", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await lapsedOrder(token, 0n);
      await token.write.expireOrders([[0n]]); // available 2, reserved 0

      await create(token, 0n, [0n]);

      assert.deepEqual(await statuses(token), [EXPIRED, WAITING]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 1); // no double release: 2 - 1 reserved
      assert.equal(reward.reserved, 1);
    });

    it("(g) an Expired id of ANOTHER reward still reverts NotExpirable", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await token.write.createReward(["Pencil", 3n, 1]);
      await lapsedOrder(token, 1n);
      await token.write.expireOrders([[0n]]);

      await viem.assertions.revertWithCustomErrorWithArgs(
        create(token, 0n, [0n]),
        token,
        "NotExpirable",
        [0n],
      );
    });

    it("griefing: a third party expiring the id first does not break createOrder", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);
      // The dApp read the order as expired and builds createOrder([0n]) ...
      // ... but someone front-runs it with expireOrders.
      await token.write.expireOrders([[0n]], { account: stranger.account });

      await create(token, 0n, [0n]);
      assert.deepEqual(await statuses(token), [EXPIRED, WAITING]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 0);
      assert.equal(reward.reserved, 1);
    });

    it("an unknown id reverts NotExpirable", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await viem.assertions.revertWithCustomErrorWithArgs(
        create(token, 0n, [7n]),
        token,
        "NotExpirable",
        [7n],
      );
    });
  });

  describe("expireOrders", function () {
    it("releases stock for valid ids and emits OrderExpired per id", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 2]);
      await create(token, 0n, [], 60n);
      await create(token, 0n, [], 60n);
      await networkHelpers.time.increase(61);

      await viem.assertions.emitWithArgs(
        token.write.expireOrders([[0n, 1n]]),
        token,
        "OrderExpired",
        [0n],
      );
      assert.deepEqual(await statuses(token), [EXPIRED, EXPIRED]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 2);
      assert.equal(reward.reserved, 0);
    });

    it("is permissionless", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);
      await token.write.expireOrders([[0n]], { account: stranger.account });
      assert.deepEqual(await statuses(token), [EXPIRED]);
    });

    it("reverts NotExpirable(id) for a non-expired, unknown or duplicate id", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await create(token, 0n, [], 60n);
      await create(token, 0n, [], 3600n);
      await networkHelpers.time.increase(61); // only order 0 lapsed

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.expireOrders([[1n]]),
        token,
        "NotExpirable",
        [1n],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.expireOrders([[9n]]),
        token,
        "NotExpirable",
        [9n],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.expireOrders([[0n, 0n]]),
        token,
        "NotExpirable",
        [0n],
      );
      // Nothing was persisted by the reverted calls.
      assert.deepEqual(await statuses(token), [WAITING, WAITING]);
    });

    it("does not check which reward the ids belong to", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await token.write.createReward(["Pencil", 3n, 1]);
      await create(token, 0n, [], 60n);
      await create(token, 1n, [], 60n);
      await networkHelpers.time.increase(61);

      await token.write.expireOrders([[0n, 1n]]);
      const rewards = await token.read.getRewards([0n, 50n]);
      assert.equal(rewards[0].available, 1);
      assert.equal(rewards[1].available, 1);
    });

    it("an empty array is a no-op", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      await token.write.expireOrders([[]]);
      assert.deepEqual(await statuses(token), [WAITING]);
    });

    it("releases the expired order of an inactive reward", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);
      await token.write.updateReward([0n, "Sticker", 5n, false]);

      await token.write.expireOrders([[0n]]);
      const [reward] = await token.read.getRewards([0n, 50n]);
      assert.equal(reward.available, 1);
      assert.equal(reward.reserved, 0);
    });

    it("51 ids revert TooManyIds", async function () {
      const token = await deployClass();
      const ids = Array.from({ length: 51 }, (_, i) => BigInt(i));
      await viem.assertions.revertWithCustomError(
        token.write.expireOrders([ids]),
        token,
        "TooManyIds",
      );
    });

    it("race: expireOrders on an id already expired reverts", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await lapsedOrder(token, 0n);
      await token.write.expireOrders([[0n]], { account: stranger.account });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.expireOrders([[0n]]),
        token,
        "NotExpirable",
        [0n],
      );
    });

    it("expires exactly at expiresAt (single >= boundary)", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n, [], 60n);
      const [order] = await token.read.getOrders([0n, 1n]);
      const expiresAt = Number(order.expiresAt);

      await networkHelpers.time.setNextBlockTimestamp(expiresAt - 1);
      await assert.rejects(token.write.expireOrders([[0n]]), /NotExpirable/);

      await networkHelpers.time.setNextBlockTimestamp(expiresAt);
      await token.write.expireOrders([[0n]]);
      assert.deepEqual(await statuses(token), [EXPIRED]);
    });
  });

  describe("reserved == count(Waiting) invariant", function () {
    it("holds per reward over a mixed create/expire sequence", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 4]);
      await token.write.createReward(["Pencil", 3n, 3]);

      async function check() {
        const orders = await token.read.getOrders([0n, 50n]);
        const rewards = await token.read.getRewards([0n, 50n]);
        for (let r = 0; r < rewards.length; r++) {
          const waiting = orders.filter((o) => o.rewardId === r && o.status === WAITING).length;
          assert.equal(rewards[r].reserved, waiting, `reward ${r}`);
        }
      }

      await create(token, 0n, [], 60n);
      await check();
      await create(token, 0n, [], 3600n);
      await create(token, 1n, [], 60n);
      await create(token, 1n, [], 3600n);
      await check();

      await networkHelpers.time.increase(61); // orders 0 and 2 lapse
      await check(); // still Waiting until released explicitly

      await token.write.expireOrders([[0n]]);
      await check();
      await create(token, 1n, [2n]);
      await check();
      await create(token, 0n, []);
      await check();

      await networkHelpers.time.increase(3600); // everything else lapses
      await token.write.expireOrders([[1n, 3n, 4n, 5n]]);
      await check();
      const rewards = await token.read.getRewards([0n, 50n]);
      assert.equal(rewards[0].reserved, 0);
      assert.equal(rewards[1].reserved, 0);
    });
  });

  describe("getOrders", function () {
    it("paginates and clamps", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 5]);
      for (let i = 0; i < 5; i++) await create(token, 0n);

      const page = await token.read.getOrders([1n, 2n]);
      assert.deepEqual(
        page.map((o) => o.id),
        [1n, 2n],
      );
      const tail = await token.read.getOrders([3n, 10n]);
      assert.deepEqual(
        tail.map((o) => o.id),
        [3n, 4n],
      );
      assert.equal((await token.read.getOrders([5n, 1n])).length, 0);
      assert.equal((await token.read.getOrders([99n, 1n])).length, 0);
    });

    it("caps count at 50", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 60]);
      for (let i = 0; i < 52; i++) await create(token, 0n);

      assert.equal((await token.read.getOrders([0n, 1000n])).length, 50);
      assert.equal((await token.read.getOrders([50n, 1000n])).length, 2);
    });

    it("exposes the expired flag only for Waiting orders past expiry", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 3]);
      await create(token, 0n, [], 60n);
      await create(token, 0n, [], 3600n);

      let orders = await token.read.getOrders([0n, 10n]);
      assert.deepEqual(
        orders.map((o) => o.expired),
        [false, false],
      );

      await networkHelpers.time.increase(61);
      orders = await token.read.getOrders([0n, 10n]);
      assert.deepEqual(
        orders.map((o) => o.expired),
        [true, false],
      );
      assert.equal(orders[0].status, WAITING); // stored status stays Waiting

      await token.write.expireOrders([[0n]]);
      orders = await token.read.getOrders([0n, 10n]);
      assert.equal(orders[0].status, EXPIRED);
      assert.equal(orders[0].expired, false); // released: no longer Waiting
    });

    it("flips the expired flag at exactly block.timestamp == expiresAt", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n, [], 60n);
      const [order] = await token.read.getOrders([0n, 1n]);
      const expiresAt = Number(order.expiresAt);

      await networkHelpers.time.increaseTo(expiresAt - 1);
      assert.equal((await token.read.getOrders([0n, 1n]))[0].expired, false);

      await networkHelpers.time.increaseTo(expiresAt);
      assert.equal((await token.read.getOrders([0n, 1n]))[0].expired, true);
    });
  });

  describe("order-address guards", function () {
    it("a mint to an order address reverts MintToOrderAddress", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      const address = await token.read.orderAddressOf([0n]);

      await viem.assertions.revertWithCustomError(
        token.write.mint([address, 5n]),
        token,
        "MintToOrderAddress",
      );
      assert.equal(await token.read.totalSupply(), 0n);
    });

    it("a transfer to a known order address reverts OrderNotPayable and strands nothing", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      const address = await token.read.orderAddressOf([0n]);
      await token.write.mint([w1.account.address, 10n]);

      await viem.assertions.revertWithCustomError(
        token.write.transfer([address, 5n], { account: w1.account }),
        token,
        "OrderNotPayable",
      );
      assert.equal(await token.read.balanceOf([w1.account.address]), 10n);
      assert.equal(await token.read.balanceOf([address]), 0n);
    });

    it("transfer and transferFrom to the class address revert DirectEscrowTransfer", async function () {
      const token = await deployClass();
      await token.write.mint([w1.account.address, 10n]);

      await viem.assertions.revertWithCustomError(
        token.write.transfer([token.address, 1n], { account: w1.account }),
        token,
        "DirectEscrowTransfer",
      );
      await token.write.approve([stranger.account.address, 5n], { account: w1.account });
      await viem.assertions.revertWithCustomError(
        token.write.transferFrom([w1.account.address, token.address, 1n], {
          account: stranger.account,
        }),
        token,
        "DirectEscrowTransfer",
      );
    });

    it("a mint to the class address reverts DirectEscrowTransfer", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.write.mint([token.address, 1n]),
        token,
        "DirectEscrowTransfer",
      );
    });

    it("transferFrom to an order address reverts OrderNotPayable", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      const address = await token.read.orderAddressOf([0n]);
      await token.write.mint([w1.account.address, 10n]);
      await token.write.approve([stranger.account.address, 5n], { account: w1.account });

      await viem.assertions.revertWithCustomError(
        token.write.transferFrom([w1.account.address, address, 5n], {
          account: stranger.account,
        }),
        token,
        "OrderNotPayable",
      );
      assert.equal(await token.read.balanceOf([w1.account.address]), 10n);
    });

    it("approve with an order address as spender is still allowed", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      const address = await token.read.orderAddressOf([0n]);

      await token.write.approve([address, 3n], { account: w1.account });
      assert.equal(await token.read.allowance([w1.account.address, address]), 3n);
    });

    it("ordinary transfers are unaffected", async function () {
      const token = await deployClass();
      await token.write.createReward(["Sticker", 5n, 1]);
      await create(token, 0n);
      await token.write.mint([w1.account.address, 10n]);

      await token.write.transfer([stranger.account.address, 4n], { account: w1.account });
      assert.equal(await token.read.balanceOf([stranger.account.address]), 4n);
      await token.write.mint([stranger.account.address, 1n]);
    });
  });
});
