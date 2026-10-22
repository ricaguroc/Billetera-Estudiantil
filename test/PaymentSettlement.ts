import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { zeroAddress } from "viem";

// Slice 2b: payment through the order address, escrow, settlement and refunds.
const WAITING = 1;
const PAID = 2;
const DELIVERED = 3;
const REJECTED = 4;
const EXPIRED = 5;
const REFUNDED = 6;
const DAY = 24n * 60n * 60n;

describe("ClassToken payment and settlement", async function () {
  const { viem, networkHelpers } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [teacher, stranger, w1, w2, w3] = await viem.getWalletClients();

  async function deployClass() {
    const token = await viem.deployContract("ClassToken", [
      "Class",
      "CCL",
      1000n,
      teacher.account.address,
    ]);
    await token.write.setStudent(["ana", w1.account.address]);
    await token.write.createReward(["Sticker", 5n, 4]);
    await token.write.mint([w1.account.address, 20n]);
    await token.write.mint([w2.account.address, 20n]);
    return token;
  }
  type Token = Awaited<ReturnType<typeof deployClass>>;

  const create = (token: Token, rewardId = 0n, label = "ana", ttl = 900n, ids: bigint[] = []) =>
    token.write.createOrder([rewardId, label, "", ttl, ids]);

  /** Creates a 5-CCL order and returns its address. */
  async function openOrder(token: Token, ttl = 900n) {
    await create(token, 0n, "ana", ttl);
    const id = (await token.read.orderCount()) - 1n;
    return { id, address: await token.read.orderAddressOf([id]) };
  }

  const pay = (token: Token, to: `0x${string}`, amount: bigint, from = w1) =>
    token.write.transfer([to, amount], { account: from.account });

  async function order(token: Token, id: bigint) {
    return (await token.read.getOrders([id, 1n]))[0];
  }

  async function paidOrder(token: Token, from = w1) {
    const { id, address } = await openOrder(token);
    await pay(token, address, 5n, from);
    return { id, address };
  }

  describe("payment", function () {
    it("an exact payment escrows the amount, marks Paid and records the payer", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);

      const hash = await pay(token, address, 5n);
      const receipt = await publicClient.getTransactionReceipt({ hash });
      const paidAt = (await publicClient.getBlock({ blockNumber: receipt.blockNumber })).timestamp;

      const o = await order(token, id);
      assert.equal(o.status, PAID);
      assert.equal(o.payer.toLowerCase(), w1.account.address.toLowerCase());
      assert.equal(o.paidAt, paidAt);
      assert.equal(o.refundableAt, paidAt + 30n * DAY);
      assert.equal(await token.read.balanceOf([w1.account.address]), 15n);
      assert.equal(await token.read.balanceOf([token.address]), 5n);
      assert.equal(await token.read.balanceOf([address]), 0n);
      assert.equal(await token.read.paidTotal(), 5n);
      assert.equal(await token.read.totalSupply(), 40n);
    });

    it("emits the two-hop Transfer logs and OrderPaid", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);

      const hash = await pay(token, address, 5n);
      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const range = { fromBlock: blockNumber, toBlock: blockNumber };

      const transfers = await token.getEvents.Transfer({}, range);
      assert.equal(transfers.length, 2);
      assert.equal(transfers[0].args.from?.toLowerCase(), w1.account.address.toLowerCase());
      assert.equal(transfers[0].args.to?.toLowerCase(), address.toLowerCase());
      assert.equal(transfers[0].args.value, 5n);
      assert.equal(transfers[1].args.from?.toLowerCase(), address.toLowerCase());
      assert.equal(transfers[1].args.to?.toLowerCase(), token.address.toLowerCase());
      assert.equal(transfers[1].args.value, 5n);

      const paid = await token.getEvents.OrderPaid({}, range);
      assert.equal(paid.length, 1);
      assert.equal(paid[0].args.id, id);
      assert.equal(paid[0].args.amount, 5n);
      assert.equal(paid[0].args.mismatch, false);
      assert.equal(paid[0].args.refundableAt, (await order(token, id)).refundableAt);
    });

    it("an underpay or overpay reverts WrongAmount and moves nothing", async function () {
      const token = await deployClass();
      const { address } = await openOrder(token);

      for (const amount of [4n, 6n, 0n]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          pay(token, address, amount),
          token,
          "WrongAmount",
          [5n, amount],
        );
      }
      assert.equal(await token.read.balanceOf([w1.account.address]), 20n);
      assert.equal(await token.read.paidTotal(), 0n);
    });

    it("the order keeps its price snapshot after a price change", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.updateReward([0n, "Sticker", 8n, true]);

      await viem.assertions.revertWithCustomError(pay(token, address, 8n), token, "WrongAmount");
      await pay(token, address, 5n);
      assert.equal((await order(token, id)).status, PAID);
    });

    it("a Waiting order past its expiry reverts OrderHasExpired", async function () {
      const token = await deployClass();
      const { address } = await openOrder(token, 60n);
      await networkHelpers.time.increase(61);

      await viem.assertions.revertWithCustomError(
        pay(token, address, 5n),
        token,
        "OrderHasExpired",
      );
      assert.equal(await token.read.balanceOf([w1.account.address]), 20n);
    });

    it("a swept (Expired) order reverts OrderHasExpired", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token, 60n);
      await networkHelpers.time.increase(61);
      await token.write.expireOrders([[id]]);
      assert.equal((await order(token, id)).status, EXPIRED);

      await viem.assertions.revertWithCustomError(
        pay(token, address, 5n),
        token,
        "OrderHasExpired",
      );
    });

    it("payment is accepted one second before expiry and refused at expiresAt", async function () {
      const token = await deployClass();
      const a = await openOrder(token, 60n);
      const expiresA = (await order(token, a.id)).expiresAt;
      await networkHelpers.time.setNextBlockTimestamp(expiresA - 1n);
      await pay(token, a.address, 5n);
      assert.equal((await order(token, a.id)).status, PAID);

      const b = await openOrder(token, 60n);
      const expiresB = (await order(token, b.id)).expiresAt;
      await networkHelpers.time.setNextBlockTimestamp(expiresB);
      await viem.assertions.revertWithCustomError(
        pay(token, b.address, 5n),
        token,
        "OrderHasExpired",
      );
    });

    it("a Paid, Delivered, Rejected or Refunded order reverts OrderNotPayable", async function () {
      const token = await deployClass();
      const paid = await paidOrder(token);
      await viem.assertions.revertWithCustomError(
        pay(token, paid.address, 5n, w2),
        token,
        "OrderNotPayable",
      );

      const delivered = await paidOrder(token);
      await token.write.deliverOrder([delivered.id]);
      const rejected = await paidOrder(token);
      await token.write.rejectOrder([rejected.id]);
      const waitingRejected = await openOrder(token);
      await token.write.rejectOrder([waitingRejected.id]);
      const refunded = await paidOrder(token);
      await networkHelpers.time.increase(30n * DAY);
      await token.write.refundStale([refunded.id]);

      for (const closed of [delivered, rejected, waitingRejected, refunded]) {
        await viem.assertions.revertWithCustomError(
          pay(token, closed.address, 5n, w2),
          token,
          "OrderNotPayable",
        );
      }
    });

    it("transferFrom pays like a transfer and records the token owner as payer", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.approve([stranger.account.address, 5n], { account: w1.account });

      await token.write.transferFrom([w1.account.address, address, 5n], {
        account: stranger.account,
      });
      const o = await order(token, id);
      assert.equal(o.status, PAID);
      assert.equal(o.payer.toLowerCase(), w1.account.address.toLowerCase());
      assert.equal(await token.read.balanceOf([w1.account.address]), 15n);
      assert.equal(await token.read.balanceOf([stranger.account.address]), 0n);
    });

    it("a wrong transferFrom amount reverts WrongAmount", async function () {
      const token = await deployClass();
      const { address } = await openOrder(token);
      await token.write.approve([stranger.account.address, 9n], { account: w1.account });
      await viem.assertions.revertWithCustomError(
        token.write.transferFrom([w1.account.address, address, 6n], {
          account: stranger.account,
        }),
        token,
        "WrongAmount",
      );
    });

    it("paying one order leaves another Waiting with its reservation intact", async function () {
      const token = await deployClass();
      const a = await openOrder(token);
      const b = await openOrder(token);
      await pay(token, a.address, 5n);

      assert.equal((await order(token, a.id)).status, PAID);
      assert.equal((await order(token, b.id)).status, WAITING);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.reserved, 2);
      assert.equal(reward.available, 2);
    });

    it("a payer without enough balance reverts ERC20InsufficientBalance and the order is unchanged", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await viem.assertions.revertWithCustomError(
        pay(token, address, 5n, w3),
        token,
        "ERC20InsufficientBalance",
      );
      const o = await order(token, id);
      assert.equal(o.status, WAITING);
      assert.equal(o.payer, zeroAddress);
      assert.equal(await token.read.paidTotal(), 0n);
    });

    it("a mismatch is also flagged when a spender pays through transferFrom", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.approve([stranger.account.address, 5n], { account: w2.account });
      await token.write.transferFrom([w2.account.address, address, 5n], {
        account: stranger.account,
      });
      const o = await order(token, id);
      assert.equal(o.payer.toLowerCase(), w2.account.address.toLowerCase());
      assert.equal(o.mismatch, true);
    });

    it("an order whose reward was deactivated afterwards can still be paid", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.updateReward([0n, "Sticker", 5n, false]);
      await pay(token, address, 5n);
      assert.equal((await order(token, id)).status, PAID);
    });

    it("mint to the class and to an order address still reverts", async function () {
      const token = await deployClass();
      const { address } = await openOrder(token);
      await viem.assertions.revertWithCustomError(
        token.write.mint([address, 1n]),
        token,
        "MintToOrderAddress",
      );
      await viem.assertions.revertWithCustomError(
        token.write.mint([token.address, 1n]),
        token,
        "DirectEscrowTransfer",
      );
    });
  });

  describe("payer mismatch", function () {
    it("no flag when the payer is the linked wallet", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await pay(token, address, 5n, w1);
      const o = await order(token, id);
      assert.equal(o.mismatch, false);
      assert.equal(o.payerLabel, "ana");
    });

    it("flags a different payer and reports the payer's own roster label", async function () {
      const token = await deployClass();
      await token.write.setStudent(["ben", w2.account.address]);
      const { id, address } = await openOrder(token);

      const hash = await pay(token, address, 5n, w2);
      const o = await order(token, id);
      assert.equal(o.mismatch, true);
      assert.equal(o.payerLabel, "ben");
      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const paid = await token.getEvents.OrderPaid({}, { fromBlock: blockNumber, toBlock: blockNumber });
      assert.equal(paid[0].args.mismatch, true);
    });

    it("a payer that is not on the roster is flagged with an empty payerLabel", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.mint([w3.account.address, 5n]);
      await pay(token, address, 5n, w3);
      const o = await order(token, id);
      assert.equal(o.mismatch, true);
      assert.equal(o.payerLabel, "");
    });

    it("is evaluated at payment time: relinking before the payment avoids the flag", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.setStudent(["ana", w2.account.address]);
      await pay(token, address, 5n, w2);
      assert.equal((await order(token, id)).mismatch, false);
    });

    it("is evaluated at payment time: relinking before the payment can create the flag", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.setStudent(["ana", w2.account.address]);
      await pay(token, address, 5n, w1);
      assert.equal((await order(token, id)).mismatch, true);
    });

    it("no flag when the label is unlinked", async function () {
      const token = await deployClass();
      const { id, address } = await openOrder(token);
      await token.write.setStudent(["ana", zeroAddress]);
      await pay(token, address, 5n, w2);
      assert.equal((await order(token, id)).mismatch, false);
    });
  });

  describe("deliverOrder", function () {
    it("burns the escrow, counts the redemption and keeps the reservation consumed", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);

      await token.write.deliverOrder([id]);
      assert.equal((await order(token, id)).status, DELIVERED);
      assert.equal(await token.read.paidTotal(), 0n);
      assert.equal(await token.read.balanceOf([token.address]), 0n);
      assert.equal(await token.read.totalSupply(), 35n);
      assert.equal(await token.read.burned(), 5n);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.redeemed, 1);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.available, 3);
    });

    it("emits OrderDelivered and a burn Transfer that is not intercepted", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);
      const hash = await token.write.deliverOrder([id]);
      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const range = { fromBlock: blockNumber, toBlock: blockNumber };

      const delivered = await token.getEvents.OrderDelivered({}, range);
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].args.id, id);
      const transfers = await token.getEvents.Transfer({}, range);
      assert.equal(transfers.length, 1);
      assert.equal(transfers[0].args.from?.toLowerCase(), token.address.toLowerCase());
      assert.equal(transfers[0].args.to, zeroAddress);
      assert.equal(transfers[0].args.value, 5n);
    });

    it("deliver reverts OrderNotSettleable for a Waiting order and for a repeat settle", async function () {
      const token = await deployClass();
      const waiting = await openOrder(token);
      await viem.assertions.revertWithCustomError(
        token.write.deliverOrder([waiting.id]),
        token,
        "OrderNotSettleable",
      );

      const done = await paidOrder(token);
      await token.write.deliverOrder([done.id]);
      await viem.assertions.revertWithCustomError(
        token.write.deliverOrder([done.id]),
        token,
        "OrderNotSettleable",
      );
      await viem.assertions.revertWithCustomError(
        token.write.rejectOrder([done.id]),
        token,
        "OrderNotSettleable",
      );
    });

    it("reverts OrderNotFound for an unknown id and NotOwner for a stranger", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);
      await viem.assertions.revertWithCustomError(
        token.write.deliverOrder([99n]),
        token,
        "OrderNotFound",
      );
      await viem.assertions.revertWithCustomError(
        token.write.deliverOrder([id], { account: stranger.account }),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.rejectOrder([id], { account: w1.account }),
        token,
        "NotOwner",
      );
    });
  });

  describe("rejectOrder", function () {
    it("rejects a Waiting order without moving tokens and releases the stock", async function () {
      const token = await deployClass();
      const { id } = await openOrder(token);

      const hash = await token.write.rejectOrder([id]);
      assert.equal((await order(token, id)).status, REJECTED);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.available, 4);
      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const transfers = await token.getEvents.Transfer({}, { fromBlock: blockNumber, toBlock: blockNumber });
      assert.equal(transfers.length, 0);
    });

    it("rejects an expired Waiting order and releases the stock exactly once", async function () {
      const token = await deployClass();
      const { id } = await openOrder(token, 60n);
      await networkHelpers.time.increase(61);

      await token.write.rejectOrder([id]);
      assert.equal((await order(token, id)).status, REJECTED);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.available, 4);

      await viem.assertions.revertWithCustomError(
        token.write.rejectOrder([id]),
        token,
        "OrderNotSettleable",
      );
      await viem.assertions.revertWithCustomError(
        token.write.expireOrders([[id]]),
        token,
        "NotExpirable",
      );
    });

    it("rejects an already swept Expired order with OrderNotSettleable", async function () {
      const token = await deployClass();
      const { id } = await openOrder(token, 60n);
      await networkHelpers.time.increase(61);
      await token.write.expireOrders([[id]]);
      await viem.assertions.revertWithCustomError(
        token.write.rejectOrder([id]),
        token,
        "OrderNotSettleable",
      );
    });

    it("refunds a Paid order to the payer, keeps supply and releases the stock", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token, w2);

      const hash = await token.write.rejectOrder([id]);
      assert.equal((await order(token, id)).status, REJECTED);
      assert.equal(await token.read.balanceOf([w2.account.address]), 20n);
      assert.equal(await token.read.balanceOf([token.address]), 0n);
      assert.equal(await token.read.paidTotal(), 0n);
      assert.equal(await token.read.totalSupply(), 40n);
      assert.equal(await token.read.burned(), 0n);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.available, 4);

      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const rejected = await token.getEvents.OrderRejected(
        {},
        { fromBlock: blockNumber, toBlock: blockNumber },
      );
      assert.equal(rejected[0].args.refundTo?.toLowerCase(), w2.account.address.toLowerCase());
      assert.equal(rejected[0].args.amount, 5n);
    });

    it("rejecting a Paid order after expiresAt still refunds the payer", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);
      await networkHelpers.time.increase(2n * DAY);
      await token.write.rejectOrder([id]);
      assert.equal((await order(token, id)).status, REJECTED);
      assert.equal(await token.read.balanceOf([w1.account.address]), 20n);
      assert.equal(await token.read.paidTotal(), 0n);
    });

    it("the refund is not intercepted: one plain Transfer to the payer", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);
      const hash = await token.write.rejectOrder([id]);
      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const transfers = await token.getEvents.Transfer({}, { fromBlock: blockNumber, toBlock: blockNumber });
      assert.equal(transfers.length, 1);
      assert.equal(transfers[0].args.from?.toLowerCase(), token.address.toLowerCase());
      assert.equal(transfers[0].args.to?.toLowerCase(), w1.account.address.toLowerCase());
    });
  });

  describe("refundStale", function () {
    it("reverts NotStale before the deadline, succeeds exactly at it, and is permissionless", async function () {
      const token = await deployClass();
      const { id } = await paidOrder(token);
      const { refundableAt } = await order(token, id);

      await networkHelpers.time.setNextBlockTimestamp(refundableAt - 1n);
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([id], { account: stranger.account }),
        token,
        "NotStale",
      );

      await networkHelpers.time.setNextBlockTimestamp(refundableAt);
      const hash = await token.write.refundStale([id], { account: stranger.account });
      const o = await order(token, id);
      assert.equal(o.status, REFUNDED);
      assert.equal(await token.read.balanceOf([w1.account.address]), 20n);
      assert.equal(await token.read.paidTotal(), 0n);
      assert.equal(await token.read.totalSupply(), 40n);
      const [reward] = await token.read.getRewards([0n, 1n]);
      assert.equal(reward.reserved, 0);
      assert.equal(reward.available, 4);

      const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
      const range = { fromBlock: blockNumber, toBlock: blockNumber };
      const refunded = await token.getEvents.OrderRefunded({}, range);
      assert.equal(refunded[0].args.id, id);
      assert.equal(refunded[0].args.amount, 5n);
      const transfers = await token.getEvents.Transfer({}, range);
      assert.equal(transfers.length, 1);
    });

    it("reverts OrderNotSettleable for non-Paid orders and a second refund", async function () {
      const token = await deployClass();
      const waiting = await openOrder(token);
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([waiting.id]),
        token,
        "OrderNotSettleable",
      );
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([99n]),
        token,
        "OrderNotFound",
      );

      const { id } = await paidOrder(token);
      await networkHelpers.time.increase(30n * DAY);
      await token.write.refundStale([id]);
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([id]),
        token,
        "OrderNotSettleable",
      );
      await viem.assertions.revertWithCustomError(
        token.write.deliverOrder([id]),
        token,
        "OrderNotSettleable",
      );
    });

    it("a window change after payment keeps the stored deadline; later payments use the new window", async function () {
      const token = await deployClass();
      const first = await paidOrder(token);
      const firstDeadline = (await order(token, first.id)).refundableAt;

      await token.write.setStaleRefundWindow([90]);
      assert.equal((await order(token, first.id)).refundableAt, firstDeadline);

      const second = await paidOrder(token);
      const secondOrder = await order(token, second.id);
      assert.equal(secondOrder.refundableAt - secondOrder.paidAt, 90n * DAY);

      await networkHelpers.time.setNextBlockTimestamp(firstDeadline);
      await token.write.refundStale([first.id]);
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([second.id]),
        token,
        "NotStale",
      );
    });

    it("shortening the window after payment does not shorten an existing deadline", async function () {
      const token = await deployClass();
      await token.write.setStaleRefundWindow([90]);
      const { id } = await paidOrder(token);
      await token.write.setStaleRefundWindow([30]);

      await networkHelpers.time.increase(31n * DAY);
      await viem.assertions.revertWithCustomError(
        token.write.refundStale([id]),
        token,
        "NotStale",
      );
    });
  });

  describe("settle matrix", function () {
    type Fn = "deliverOrder" | "rejectOrder" | "refundStale";
    const NS = "OrderNotSettleable";
    // A number is the expected resulting status; a string is the expected custom error.
    const rows: { name: string; status: number; expected: Record<Fn, number | string> }[] = [
      { name: "Waiting", status: WAITING, expected: { deliverOrder: NS, rejectOrder: REJECTED, refundStale: NS } },
      { name: "Paid", status: PAID, expected: { deliverOrder: DELIVERED, rejectOrder: REJECTED, refundStale: REFUNDED } },
      { name: "Delivered", status: DELIVERED, expected: { deliverOrder: NS, rejectOrder: NS, refundStale: NS } },
      { name: "Rejected", status: REJECTED, expected: { deliverOrder: NS, rejectOrder: NS, refundStale: NS } },
      { name: "Expired", status: EXPIRED, expected: { deliverOrder: NS, rejectOrder: NS, refundStale: NS } },
      { name: "Refunded", status: REFUNDED, expected: { deliverOrder: NS, rejectOrder: NS, refundStale: NS } },
    ];

    async function orderIn(token: Token, status: number) {
      if (status === WAITING) return (await openOrder(token)).id;
      if (status === EXPIRED) {
        const { id } = await openOrder(token, 60n);
        await networkHelpers.time.increase(61);
        await token.write.expireOrders([[id]]);
        return id;
      }
      if (status === REJECTED) {
        const { id } = await openOrder(token);
        await token.write.rejectOrder([id]);
        return id;
      }
      const { id } = await paidOrder(token);
      if (status === DELIVERED) await token.write.deliverOrder([id]);
      if (status === REFUNDED) {
        await networkHelpers.time.increase(30n * DAY);
        await token.write.refundStale([id]);
      }
      return id;
    }

    for (const row of rows) {
      for (const fn of ["deliverOrder", "rejectOrder", "refundStale"] as const) {
        it(`${fn} on a ${row.name} order`, async function () {
          const token = await deployClass();
          const id = await orderIn(token, row.status);
          // refundStale on a Paid order is only allowed once the deadline has passed.
          if (fn === "refundStale" && row.status === PAID) {
            await networkHelpers.time.increase(30n * DAY);
          }
          const expected = row.expected[fn];
          if (typeof expected === "number") {
            await token.write[fn]([id]);
            assert.equal((await order(token, id)).status, expected);
          } else {
            await viem.assertions.revertWithCustomError(token.write[fn]([id]), token, expected);
            assert.equal((await order(token, id)).status, row.status);
          }
        });
      }
    }

    it("refundStale on a Paid order before its deadline reverts NotStale", async function () {
      const token = await deployClass();
      const id = await orderIn(token, PAID);
      await viem.assertions.revertWithCustomError(token.write.refundStale([id]), token, "NotStale");
      assert.equal((await order(token, id)).status, PAID);
    });
  });

  describe("case (g): Paid and Rejected ids", function () {
    it("createOrder reverts NotExpirable for a Paid id and for a Rejected id", async function () {
      const token = await deployClass();
      const paid = await paidOrder(token);
      const rejected = await openOrder(token);
      await token.write.rejectOrder([rejected.id]);

      for (const id of [paid.id, rejected.id]) {
        await viem.assertions.revertWithCustomError(
          token.write.createOrder([0n, "ana", "", 900n, [id]]),
          token,
          "NotExpirable",
        );
      }
    });

    it("expireOrders reverts NotExpirable for Paid, Rejected, Delivered and Refunded ids", async function () {
      const token = await deployClass();
      const paid = await paidOrder(token);
      const delivered = await paidOrder(token);
      await token.write.deliverOrder([delivered.id]);
      const rejected = await openOrder(token, 60n);
      await token.write.rejectOrder([rejected.id]);
      const refunded = await paidOrder(token);
      await networkHelpers.time.increase(30n * DAY); // everything is past expiry now
      await token.write.refundStale([refunded.id]);

      for (const id of [paid.id, delivered.id, rejected.id, refunded.id]) {
        await viem.assertions.revertWithCustomError(
          token.write.expireOrders([[id]]),
          token,
          "NotExpirable",
        );
      }
    });
  });

  describe("settlement is not intercepted", function () {
    it("deliver, reject-Paid and refundStale never raise DirectEscrowTransfer or touch order logic", async function () {
      const token = await deployClass();
      const a = await paidOrder(token);
      const b = await paidOrder(token);
      const c = await paidOrder(token);

      await token.write.deliverOrder([a.id]);
      await token.write.rejectOrder([b.id]);
      await networkHelpers.time.increase(30n * DAY);
      await token.write.refundStale([c.id]);

      assert.deepEqual(
        (await token.read.getOrders([0n, 3n])).map((o) => o.status),
        [DELIVERED, REJECTED, REFUNDED],
      );
      assert.equal(await token.read.balanceOf([token.address]), 0n);
      assert.equal(await token.read.paidTotal(), 0n);
    });
  });

  describe("accounting", function () {
    it("minted 100 = circulating 92 + escrow 3 + burned 5, with circulating summed from real balances", async function () {
      const token = await deployClass(); // mints 20 to w1 and 20 to w2
      await token.write.mint([w1.account.address, 60n]);
      const burn = await openOrder(token);
      await pay(token, burn.address, 5n);
      await token.write.deliverOrder([burn.id]);
      await token.write.updateReward([0n, "Sticker", 3n, true]);
      const held = await openOrder(token);
      await pay(token, held.address, 3n);

      const circulating =
        (await token.read.balanceOf([w1.account.address])) +
        (await token.read.balanceOf([w2.account.address]));
      const escrowBalance = await token.read.balanceOf([token.address]);
      assert.equal(circulating, 92n);
      assert.equal(escrowBalance, 3n);
      assert.equal(await token.read.burned(), 5n);
      assert.equal(await token.read.minted(), 100n);
      assert.equal(
        circulating + escrowBalance + (await token.read.burned()),
        await token.read.minted(),
      );

      const stats = await token.read.stats();
      assert.equal(stats.mintedTotal, 100n);
      assert.equal(stats.burnedTotal, 5n);
      assert.equal(stats.supply, 95n);
      assert.equal(stats.escrow, 3n);
      assert.equal(stats.escrowBalance, escrowBalance);
    });

    it("paidTotal and the contract balance move together through every settlement", async function () {
      const token = await deployClass();
      const check = async (expected: bigint) => {
        assert.equal(await token.read.paidTotal(), expected);
        assert.equal(await token.read.balanceOf([token.address]), expected);
      };

      const a = await paidOrder(token);
      const b = await paidOrder(token);
      const c = await paidOrder(token);
      await check(15n);
      await token.write.deliverOrder([a.id]);
      await check(10n);
      await token.write.rejectOrder([b.id]);
      await check(5n);
      await networkHelpers.time.increase(30n * DAY);
      await token.write.refundStale([c.id]);
      await check(0n);
    });

    it("direct transfers to the class cannot desync escrow", async function () {
      const token = await deployClass();
      await paidOrder(token);
      await viem.assertions.revertWithCustomError(
        pay(token, token.address, 1n),
        token,
        "DirectEscrowTransfer",
      );
      assert.equal(await token.read.paidTotal(), await token.read.balanceOf([token.address]));
    });

    it("circulating supply cap: delivering frees capacity, so minting can continue past the cumulative total", async function () {
      const token = await viem.deployContract("ClassToken", [
        "Class",
        "CCL",
        100n,
        teacher.account.address,
      ]);
      await token.write.setStudent(["ana", w1.account.address]);
      await token.write.createReward(["Sticker", 10n, 5]);
      await token.write.mint([w1.account.address, 100n]);
      await viem.assertions.revertWithCustomError(
        token.write.mint([w1.account.address, 1n]),
        token,
        "MaxSupplyExceeded",
      );

      const { id, address } = await openOrder(token);
      await pay(token, address, 10n);
      // Escrowed tokens still count as supply.
      await viem.assertions.revertWithCustomError(
        token.write.mint([w1.account.address, 1n]),
        token,
        "MaxSupplyExceeded",
      );
      await token.write.deliverOrder([id]);

      await token.write.mint([w1.account.address, 10n]);
      assert.equal(await token.read.minted(), 110n);
      assert.equal(await token.read.maxSupply(), 100n);
      assert.equal(await token.read.totalSupply(), 100n);
      await viem.assertions.revertWithCustomError(
        token.write.mint([w1.account.address, 1n]),
        token,
        "MaxSupplyExceeded",
      );
    });
  });

  describe("full-sequence invariants", function () {
    it("holds after EVERY mutating call across create/pay/deliver/reject/expire/refund", async function () {
      const token = await deployClass();
      await token.write.createReward(["Pencil", 3n, 3]);
      const initialStock = [4, 3];

      async function check(label: string) {
        const orders = await token.read.getOrders([0n, 50n]);
        const rewards = await token.read.getRewards([0n, 50n]);
        for (let r = 0; r < rewards.length; r++) {
          const mine = orders.filter((o) => o.rewardId === r);
          const open = mine.filter((o) => o.status === WAITING || o.status === PAID).length;
          const delivered = mine.filter((o) => o.status === DELIVERED).length;
          assert.equal(rewards[r].reserved, open, `${label}: reserved ${r}`);
          assert.equal(rewards[r].redeemed, delivered, `${label}: redeemed ${r}`);
          // Every unit of stock is either free, held by an open order, or consumed.
          assert.equal(
            rewards[r].available + rewards[r].reserved + rewards[r].redeemed,
            initialStock[r],
            `${label}: stock ${r}`,
          );
        }
        assert.equal(await token.read.paidTotal(), await token.read.balanceOf([token.address]), label);
        const supply = await token.read.totalSupply();
        assert.equal(await token.read.minted(), supply + (await token.read.burned()), label);
      }
      const step = async (label: string, action: Promise<unknown>) => {
        await action;
        await check(label);
      };

      await check("start");
      const o0 = await openOrder(token);
      await check("create 0");
      const o1 = await openOrder(token);
      await check("create 1");
      const o2 = await openOrder(token);
      await check("create 2");
      const o3 = await openOrder(token, 60n);
      await check("create 3");
      await step("create 4", create(token, 1n, "ana", 900n));
      await step("create 5", create(token, 1n, "ana", 900n));

      await step("pay 0", pay(token, o0.address, 5n));
      await step("pay 1", pay(token, o1.address, 5n, w2));
      await step("pay 2", pay(token, o2.address, 5n));
      await step("pay 4", pay(token, await token.read.orderAddressOf([4n]), 3n));

      await step("deliver 0", token.write.deliverOrder([o0.id]));
      await step("reject paid 1", token.write.rejectOrder([o1.id]));
      await step("reject waiting 5", token.write.rejectOrder([5n]));

      await networkHelpers.time.increase(61);
      await step("expire 3", token.write.expireOrders([[o3.id]]));
      await step("recreate", create(token, 0n, "ana", 900n, []));

      await step("deliver 4", token.write.deliverOrder([4n]));
      await networkHelpers.time.increase(30n * DAY);
      await step("refund 2", token.write.refundStale([o2.id]));

      const statuses = (await token.read.getOrders([0n, 50n])).map((o) => o.status);
      assert.deepEqual(statuses, [DELIVERED, REJECTED, REFUNDED, EXPIRED, DELIVERED, REJECTED, WAITING]);
    });
  });
});
