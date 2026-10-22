import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, zeroAddress } from "viem";

const DAY = 86_400;

describe("ClassToken", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent, stranger] = await viem.getWalletClients();

  async function deployClass(maxSupply: bigint = 1000n) {
    return viem.deployContract("ClassToken", [
      "3ro B - Matematica",
      "CCL",
      maxSupply,
      teacher.account.address,
    ]);
  }

  describe("identity", function () {
    it("has no decimals and takes name, symbol, cap and owner from the constructor", async function () {
      const token = await deployClass(1234n);

      assert.equal(await token.read.decimals(), 0);
      assert.equal(await token.read.name(), "3ro B - Matematica");
      assert.equal(await token.read.symbol(), "CCL");
      assert.equal(await token.read.maxSupply(), 1234n);
      assert.equal(await token.read.owner(), getAddress(teacher.account.address));
    });

    it("rejects a zero owner at construction", async function () {
      await assert.rejects(
        viem.deployContract("ClassToken", ["Class", "CCL", 1000n, zeroAddress]),
        /InvalidOwner/,
      );
    });

    it("exposes no way to transfer or renounce the owner", async function () {
      const token = await deployClass();
      const names = token.abi.filter((e) => e.type === "function").map((e) => e.name);

      for (const forbidden of [
        "transferOwnership",
        "renounceOwnership",
        "acceptOwnership",
        "setOwner",
      ]) {
        assert.ok(!names.includes(forbidden), forbidden);
      }
    });

    it("rejects every owner function from any other caller", async function () {
      const token = await deployClass();
      const as = { account: stranger.account };

      await viem.assertions.revertWithCustomError(
        token.write.mint([student.account.address, 1n], as),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.setMaxSupply([2000n], as),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.setStaleRefundWindow([60], as),
        token,
        "NotOwner",
      );
      await viem.assertions.revertWithCustomError(
        token.write.setStudent(["ana", student.account.address], as),
        token,
        "NotOwner",
      );
    });
  });

  describe("mint and cap", function () {
    it("mints to any address, including the owner itself", async function () {
      const token = await deployClass();

      await token.write.mint([teacher.account.address, 100n]);
      await token.write.mint([student.account.address, 5n]);

      assert.equal(await token.read.balanceOf([teacher.account.address]), 100n);
      assert.equal(await token.read.balanceOf([student.account.address]), 5n);
      assert.equal(await token.read.totalSupply(), 105n);
    });

    it("allows exactly the remaining capacity and rejects one more", async function () {
      const token = await deployClass(1000n);
      await token.write.mint([student.account.address, 950n]);

      await viem.assertions.revertWithCustomError(
        token.write.mint([student.account.address, 51n]),
        token,
        "MaxSupplyExceeded",
      );
      await token.write.mint([student.account.address, 50n]);
      assert.equal(await token.read.totalSupply(), 1000n);
    });

    it("rejects a mint of zero", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.write.mint([student.account.address, 0n]),
        token,
        "InvalidAmount",
      );
    });

    it("rejects a mint to the class contract itself", async function () {
      const token = await deployClass();
      await viem.assertions.revertWithCustomError(
        token.write.mint([token.address, 1n]),
        token,
        "DirectEscrowTransfer",
      );
    });

    it("counts everything ever minted, separately from the live supply", async function () {
      const token = await deployClass();
      await token.write.mint([student.account.address, 40n]);
      await token.write.mint([student.account.address, 2n]);

      assert.equal(await token.read.minted(), 42n);
    });
  });

  describe("transfers", function () {
    it("moves tokens freely between ordinary addresses", async function () {
      const token = await deployClass();
      await token.write.mint([student.account.address, 10n]);

      await token.write.transfer([otherStudent.account.address, 4n], {
        account: student.account,
      });

      assert.equal(await token.read.balanceOf([student.account.address]), 6n);
      assert.equal(await token.read.balanceOf([otherStudent.account.address]), 4n);
    });

    it("supports transferFrom through an allowance", async function () {
      const token = await deployClass();
      await token.write.mint([student.account.address, 10n]);
      await token.write.approve([stranger.account.address, 7n], {
        account: student.account,
      });

      await token.write.transferFrom(
        [student.account.address, otherStudent.account.address, 7n],
        { account: stranger.account },
      );

      assert.equal(await token.read.balanceOf([student.account.address]), 3n);
      assert.equal(await token.read.balanceOf([otherStudent.account.address]), 7n);
    });

    it("rejects a plain transfer to the class contract", async function () {
      const token = await deployClass();
      await token.write.mint([student.account.address, 10n]);

      await viem.assertions.revertWithCustomError(
        token.write.transfer([token.address, 1n], { account: student.account }),
        token,
        "DirectEscrowTransfer",
      );
    });

    it("rejects a transferFrom to the class contract", async function () {
      const token = await deployClass();
      await token.write.mint([student.account.address, 10n]);
      await token.write.approve([stranger.account.address, 5n], {
        account: student.account,
      });

      await viem.assertions.revertWithCustomError(
        token.write.transferFrom([student.account.address, token.address, 5n], {
          account: stranger.account,
        }),
        token,
        "DirectEscrowTransfer",
      );
    });
  });

  describe("setMaxSupply", function () {
    it("raises and lowers the cap down to the live supply", async function () {
      const token = await deployClass(1000n);
      await token.write.mint([student.account.address, 300n]);

      await token.write.setMaxSupply([5000n]);
      assert.equal(await token.read.maxSupply(), 5000n);

      await token.write.setMaxSupply([300n]);
      assert.equal(await token.read.maxSupply(), 300n);
    });

    it("at the floor the cap is full: setMaxSupply(totalSupply) then mint(1) reverts", async function () {
      const token = await deployClass(1000n);
      await token.write.mint([student.account.address, 300n]);
      await token.write.setMaxSupply([300n]);

      await viem.assertions.revertWithCustomError(
        token.write.mint([student.account.address, 1n]),
        token,
        "MaxSupplyExceeded",
      );
    });

    it("rejects a cap below the live supply", async function () {
      const token = await deployClass(1000n);
      await token.write.mint([student.account.address, 300n]);

      await viem.assertions.revertWithCustomError(
        token.write.setMaxSupply([299n]),
        token,
        "MaxSupplyBelowSupply",
      );
    });

    it("emits the new cap", async function () {
      const token = await deployClass(1000n);
      await viem.assertions.emitWithArgs(
        token.write.setMaxSupply([2000n]),
        token,
        "MaxSupplyChanged",
        [2000n],
      );
    });
  });

  describe("setStaleRefundWindow", function () {
    it("defaults to 30 days", async function () {
      const token = await deployClass();
      assert.equal(await token.read.staleRefundWindow(), 30 * DAY);
    });

    it("accepts 30 and 180 days and stores seconds", async function () {
      const token = await deployClass();

      await token.write.setStaleRefundWindow([180]);
      assert.equal(await token.read.staleRefundWindow(), 180 * DAY);

      await token.write.setStaleRefundWindow([30]);
      assert.equal(await token.read.staleRefundWindow(), 30 * DAY);
    });

    it("rejects 29 and 181 days", async function () {
      const token = await deployClass();

      for (const days of [29, 181]) {
        await viem.assertions.revertWithCustomError(
          token.write.setStaleRefundWindow([days]),
          token,
          "InvalidWindow",
        );
      }
    });

    it("rejects a window of 0 and of the uint32 maximum", async function () {
      const token = await deployClass();

      for (const days of [0, 4_294_967_295]) {
        await viem.assertions.revertWithCustomError(
          token.write.setStaleRefundWindow([days]),
          token,
          "InvalidWindow",
        );
      }
    });

    it("emits the new window in days", async function () {
      const token = await deployClass();
      await viem.assertions.emitWithArgs(
        token.write.setStaleRefundWindow([90]),
        token,
        "StaleRefundWindowChanged",
        [90],
      );
    });
  });

  describe("stats", function () {
    it("returns the aggregate struct without shadowing totalSupply or maxSupply", async function () {
      const token = await deployClass(1000n);
      await token.write.mint([student.account.address, 100n]);

      const stats = await token.read.stats();
      assert.equal(stats.cap, 1000n);
      assert.equal(stats.mintedTotal, 100n);
      assert.equal(stats.burnedTotal, 0n);
      assert.equal(stats.supply, 100n);
      assert.equal(stats.escrow, 0n);
      assert.equal(stats.escrowBalance, 0n);
      assert.equal(stats.refundWindow, 30 * DAY);

      const fn = token.abi.find((e) => e.type === "function" && e.name === "stats");
      assert.ok(fn && fn.type === "function");
      const struct = fn.outputs[0] as unknown as { components: { name: string }[] };
      const members = struct.components.map((c) => c.name);
      assert.deepEqual(members, [
        "cap",
        "mintedTotal",
        "burnedTotal",
        "supply",
        "escrow",
        "escrowBalance",
        "refundWindow",
      ]);
      assert.ok(!members.includes("totalSupply"));
      assert.ok(!members.includes("maxSupply"));
    });

    it("starts empty", async function () {
      const token = await deployClass(10n);
      const stats = await token.read.stats();

      assert.equal(stats.supply, 0n);
      assert.equal(stats.escrow, 0n);
      assert.equal(await token.read.paidTotal(), 0n);
    });
  });
});
