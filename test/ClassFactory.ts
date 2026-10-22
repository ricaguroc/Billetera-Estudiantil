import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, zeroAddress } from "viem";

const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));

describe("ClassFactory", async function () {
  const { viem } = await network.create();
  const [admin, teacher, teacher2, stranger, newAdmin] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  async function deployFactory(uses = 10) {
    const factory = await viem.deployContract("ClassFactory", [admin.account.address]);
    if (uses > 0) await factory.write.setInviteCode([CODE_HASH, uses]);
    return factory;
  }

  async function create(
    factory: Awaited<ReturnType<typeof deployFactory>>,
    who = teacher,
    args: { code?: string; name?: string; symbol?: string; max?: bigint } = {},
  ) {
    return factory.write.createClass(
      [args.code ?? CODE, args.name ?? "3ro B", args.symbol ?? "CCL", args.max ?? 1000n],
      { account: who.account },
    );
  }

  describe("class creation", function () {
    it("creates a class owned by the caller, consumes one use and fills both registries", async function () {
      const factory = await deployFactory(3);
      await create(factory, teacher, { name: "3ro B", symbol: "MATE", max: 500n });

      assert.equal(await factory.read.inviteUsesOf([CODE_HASH]), 2);
      assert.equal(await factory.read.classCount(), 1n);

      const [byTeacher] = await factory.read.classesOf([teacher.account.address]);
      const [listed] = await factory.read.allClasses([0n, 10n]);
      assert.equal(byTeacher.cls, listed.cls);
      assert.equal(byTeacher.name, "3ro B");
      assert.equal(byTeacher.symbol, "MATE");
      assert.ok(byTeacher.createdAt > 0n);
      assert.equal(await factory.read.isClass([byTeacher.cls]), true);

      const token = await viem.getContractAt("ClassToken", byTeacher.cls);
      assert.equal(await token.read.owner(), getAddress(teacher.account.address));
      assert.equal(await token.read.name(), "3ro B");
      assert.equal(await token.read.symbol(), "MATE");
      assert.equal(await token.read.maxSupply(), 500n);
      assert.equal(await token.read.decimals(), 0);
    });

    it("emits ClassCreated with teacher, class, code hash and parameters", async function () {
      const factory = await deployFactory();
      await create(factory, teacher, { name: "Hist", symbol: "HST", max: 77n });

      const events = await publicClient.getContractEvents({
        address: factory.address,
        abi: factory.abi,
        eventName: "ClassCreated",
        fromBlock: 0n,
      });
      assert.equal(events.length, 1);
      const [info] = await factory.read.classesOf([teacher.account.address]);
      const args = events[0].args;
      assert.equal(args.teacher, getAddress(teacher.account.address));
      assert.equal(args.cls, info.cls);
      assert.equal(args.codeHash, CODE_HASH);
      assert.equal(args.name, "Hist");
      assert.equal(args.symbol, "HST");
      assert.equal(args.maxSupply, 77n);
    });

    it("reverts for an unknown code and registers nothing", async function () {
      const factory = await deployFactory();
      await assert.rejects(create(factory, teacher, { code: "nope" }), /InvalidInviteCode/);
      assert.equal(await factory.read.classCount(), 0n);
      assert.deepEqual(await factory.read.classesOf([teacher.account.address]), []);
    });

    it("reverts for a disabled code and works again after re-enabling", async function () {
      const factory = await deployFactory();
      await factory.write.setInviteCode([CODE_HASH, 0]);
      await assert.rejects(create(factory), /InvalidInviteCode/);

      await factory.write.setInviteCode([CODE_HASH, 2]);
      await create(factory);
      assert.equal(await factory.read.classCount(), 1n);
    });

    it("reverts once the uses are exhausted", async function () {
      const factory = await deployFactory(1);
      await create(factory, teacher);
      await assert.rejects(create(factory, teacher2), /InvalidInviteCode/);
      assert.equal(await factory.read.inviteUsesOf([CODE_HASH]), 0);
      assert.equal(await factory.read.classCount(), 1n);
    });

    it("keeps existing classes working after the code is disabled", async function () {
      const factory = await deployFactory();
      await create(factory, teacher);
      const [info] = await factory.read.classesOf([teacher.account.address]);

      await factory.write.setInviteCode([CODE_HASH, 0]);

      const token = await viem.getContractAt("ClassToken", info.cls);
      await token.write.mint([teacher.account.address, 5n], { account: teacher.account });
      assert.equal(await token.read.totalSupply(), 5n);
    });

    it("validates name, symbol and max supply bounds", async function () {
      const factory = await deployFactory();
      const bad = [
        { name: "" },
        { name: "x".repeat(33) },
        { symbol: "" },
        { symbol: "x".repeat(12) },
        { max: 0n },
      ];
      for (const args of bad) {
        await assert.rejects(create(factory, teacher, args), /InvalidClassParams/);
      }
      await create(factory, teacher, { name: "x".repeat(32), symbol: "x".repeat(11), max: 1n });
      assert.equal(await factory.read.classCount(), 1n);
    });
  });

  describe("class cap per teacher", function () {
    it("defaults to 5 and reverts on the next class", async function () {
      const factory = await deployFactory(20);
      assert.equal(await factory.read.maxClassesPerTeacher(), 5);
      for (let i = 0; i < 5; i++) await create(factory, teacher);
      await assert.rejects(create(factory, teacher), /ClassLimitReached/);
      // another teacher is unaffected
      await create(factory, teacher2);
      assert.equal(await factory.read.classCount(), 6n);
    });

    it("does not consume a use when the cap reverts", async function () {
      const factory = await deployFactory(20);
      await factory.write.setMaxClassesPerTeacher([1]);
      await create(factory, teacher);
      await assert.rejects(create(factory, teacher), /ClassLimitReached/);
      assert.equal(await factory.read.inviteUsesOf([CODE_HASH]), 19);
    });

    it("can be raised and lowered by the admin and is checked against the mapping", async function () {
      const factory = await deployFactory(20);
      await factory.write.setMaxClassesPerTeacher([2]);
      await create(factory, teacher);
      await create(factory, teacher);
      await assert.rejects(create(factory, teacher), /ClassLimitReached/);

      await factory.write.setMaxClassesPerTeacher([3]);
      await create(factory, teacher);
      assert.equal((await factory.read.classesOf([teacher.account.address])).length, 3);

      // lowering below the current count blocks further creation but keeps existing classes
      await factory.write.setMaxClassesPerTeacher([1]);
      await assert.rejects(create(factory, teacher), /ClassLimitReached/);
      assert.equal((await factory.read.classesOf([teacher.account.address])).length, 3);
    });

    it("a cap of zero is a kill switch for new classes and consumes no use", async function () {
      const factory = await deployFactory(5);
      await factory.write.setMaxClassesPerTeacher([0]);

      await assert.rejects(create(factory, teacher), /ClassLimitReached/);
      assert.equal(await factory.read.classCount(), 0n);
      assert.equal(await factory.read.inviteUsesOf([CODE_HASH]), 5);
    });
  });

  describe("admin", function () {
    it("rejects non-admin calls to the admin functions", async function () {
      const factory = await deployFactory();
      await assert.rejects(
        factory.write.setInviteCode([CODE_HASH, 5], { account: stranger.account }),
        /OwnableUnauthorizedAccount/,
      );
      await assert.rejects(
        factory.write.setMaxClassesPerTeacher([9], { account: stranger.account }),
        /OwnableUnauthorizedAccount/,
      );
    });

    it("emits InviteCodeSet", async function () {
      const factory = await deployFactory(0);
      await factory.write.setInviteCode([CODE_HASH, 4]);
      const events = await publicClient.getContractEvents({
        address: factory.address,
        abi: factory.abi,
        eventName: "InviteCodeSet",
        fromBlock: 0n,
      });
      assert.equal(events.length, 1);
      assert.equal(events[0].args.hash, CODE_HASH);
      assert.equal(events[0].args.uses, 4);
    });

    it("reverts renounceOwnership with RenounceDisabled and keeps the admin", async function () {
      const factory = await deployFactory();
      await assert.rejects(factory.write.renounceOwnership(), /RenounceDisabled/);
      assert.equal(await factory.read.owner(), getAddress(admin.account.address));
    });

    it("rotates the admin in two steps", async function () {
      const factory = await deployFactory();
      await factory.write.transferOwnership([newAdmin.account.address]);
      assert.equal(await factory.read.owner(), getAddress(admin.account.address));
      assert.equal(await factory.read.pendingOwner(), getAddress(newAdmin.account.address));

      await factory.write.acceptOwnership({ account: newAdmin.account });
      assert.equal(await factory.read.owner(), getAddress(newAdmin.account.address));

      await assert.rejects(
        factory.write.setInviteCode([CODE_HASH, 1], { account: admin.account }),
        /OwnableUnauthorizedAccount/,
      );
      await factory.write.setInviteCode([CODE_HASH, 1], { account: newAdmin.account });
    });

    it("gives the admin no power over a class", async function () {
      const factory = await deployFactory();
      await create(factory, teacher);
      const [info] = await factory.read.classesOf([teacher.account.address]);
      const token = await viem.getContractAt("ClassToken", info.cls);

      assert.notEqual(await token.read.owner(), getAddress(admin.account.address));
      await assert.rejects(
        token.write.mint([admin.account.address, 1n], { account: admin.account }),
        /NotOwner/,
      );
    });

    it("rejects a zero admin at construction", async function () {
      await assert.rejects(viem.deployContract("ClassFactory", [zeroAddress]), /OwnableInvalidOwner/);
    });
  });

  describe("registry", function () {
    it("lists a teacher's classes in creation order and an empty list for none", async function () {
      const factory = await deployFactory();
      await create(factory, teacher, { name: "A" });
      await create(factory, teacher2, { name: "B" });
      await create(factory, teacher, { name: "C" });

      const mine = await factory.read.classesOf([teacher.account.address]);
      assert.deepEqual(mine.map((c) => c.name), ["A", "C"]);
      const theirs = await factory.read.classesOf([teacher2.account.address]);
      assert.deepEqual(theirs.map((c) => c.name), ["B"]);
      assert.deepEqual(await factory.read.classesOf([stranger.account.address]), []);
    });

    it("paginates allClasses and clamps out-of-range requests", async function () {
      const factory = await deployFactory();
      for (let i = 0; i < 5; i++) await create(factory, teacher2, { name: `c${i}` });

      const names = async (s: bigint, c: bigint) =>
        (await factory.read.allClasses([s, c])).map((x) => x.name);
      assert.deepEqual(await names(0n, 2n), ["c0", "c1"]);
      assert.deepEqual(await names(3n, 10n), ["c3", "c4"]);
      assert.deepEqual(await names(5n, 3n), []);
      assert.deepEqual(await names(99n, 3n), []);
      assert.deepEqual(await names(0n, 0n), []);
      assert.equal((await names(0n, 1000n)).length, 5);
    });

    it("isClass is false for unknown addresses", async function () {
      const factory = await deployFactory();
      assert.equal(await factory.read.isClass([stranger.account.address]), false);
      assert.equal(await factory.read.isClass([factory.address]), false);
    });

    it("keeps two classes independent", async function () {
      const factory = await deployFactory();
      await create(factory, teacher);
      await create(factory, teacher2);
      const [a] = await factory.read.classesOf([teacher.account.address]);
      const [b] = await factory.read.classesOf([teacher2.account.address]);
      assert.notEqual(a.cls, b.cls);

      const tokenA = await viem.getContractAt("ClassToken", a.cls);
      const tokenB = await viem.getContractAt("ClassToken", b.cls);
      await tokenA.write.mint([stranger.account.address, 10n], { account: teacher.account });

      assert.equal(await tokenA.read.totalSupply(), 10n);
      assert.equal(await tokenB.read.totalSupply(), 0n);
      assert.equal(await tokenB.read.balanceOf([stranger.account.address]), 0n);
      await assert.rejects(
        tokenB.write.mint([stranger.account.address, 1n], { account: teacher.account }),
        /NotOwner/,
      );
    });
  });
});
