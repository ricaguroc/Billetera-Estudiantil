import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress } from "viem";

const MAX_SUPPLY = 1000n;

describe("CriptoClaseToken student registry", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent, newTeacher] =
    await viem.getWalletClients();

  async function deployToken() {
    return viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      MAX_SUPPLY,
    ]);
  }

  describe("registration", function () {
    it("starts with an empty roster", async function () {
      const token = await deployToken();

      assert.equal(await token.read.studentCount(), 0n);
    });

    it("puts a name to the caller's address", async function () {
      const token = await deployToken();

      await token.write.register(["Juan Perez"], { account: student.account });

      assert.equal(await token.read.studentCount(), 1n);

      const registered = await token.read.getStudent([0n]);
      assert.equal(
        registered.account,
        getAddress(student.account.address),
      );
      assert.equal(registered.name, "Juan Perez");
    });

    it("announces every registration so the roster can be followed off-chain", async function () {
      const token = await deployToken();

      await viem.assertions.emitWithArgs(
        token.write.register(["Juan Perez"], { account: student.account }),
        token,
        "StudentRegistered",
        [getAddress(student.account.address), "Juan Perez"],
      );
    });

    it("reports whether an address has registered", async function () {
      const token = await deployToken();

      assert.equal(
        await token.read.isRegistered([student.account.address]),
        false,
      );

      await token.write.register(["Juan Perez"], { account: student.account });

      assert.equal(
        await token.read.isRegistered([student.account.address]),
        true,
      );
    });

    it("keeps roster positions stable as students join", async function () {
      const token = await deployToken();

      await token.write.register(["Juan Perez"], { account: student.account });
      await token.write.register(["Ana Gomez"], {
        account: otherStudent.account,
      });

      assert.equal(await token.read.studentCount(), 2n);
      assert.equal((await token.read.getStudent([0n])).name, "Juan Perez");
      assert.equal((await token.read.getStudent([1n])).name, "Ana Gomez");
    });

    it("rejects an empty name", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.register([""], { account: student.account }),
        token,
        "StudentNameRequired",
      );
    });

    it("refuses to register the same address twice", async function () {
      const token = await deployToken();

      await token.write.register(["Juan Perez"], { account: student.account });

      await viem.assertions.revertWithCustomError(
        token.write.register(["Juan Pereira"], { account: student.account }),
        token,
        "StudentAlreadyRegistered",
      );
    });

    it("lets two students claim the same name, because a name is not a credential", async function () {
      const token = await deployToken();

      await token.write.register(["Juan Perez"], { account: student.account });
      await token.write.register(["Juan Perez"], {
        account: otherStudent.account,
      });

      assert.equal(await token.read.studentCount(), 2n);
    });

    it("rejects reading a student that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.read.getStudent([0n]),
        token,
        "StudentNotFound",
      );
    });

    it("grants no tokens and no privileges", async function () {
      const token = await deployToken();

      await token.write.register(["Juan Perez"], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 0n);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([student.account.address, 1n], {
          account: student.account,
        }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });
  });

  describe("handing the class over to another teacher", function () {
    it("does not change the owner until the new teacher accepts", async function () {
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

    it("keeps the outgoing teacher in charge while the transfer is pending", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([student.account.address, 1n], {
          account: newTeacher.account,
        }),
        token,
        "OwnableUnauthorizedAccount",
      );

      await token.write.rewardParticipation([student.account.address, 1n]);
      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });

    it("hands over control once the new teacher accepts", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);
      await token.write.acceptOwnership({ account: newTeacher.account });

      assert.equal(
        await token.read.owner(),
        getAddress(newTeacher.account.address),
      );

      await token.write.rewardParticipation([student.account.address, 2n], {
        account: newTeacher.account,
      });
      assert.equal(await token.read.balanceOf([student.account.address]), 2n);
    });

    it("only lets the nominated teacher accept", async function () {
      const token = await deployToken();

      await token.write.transferOwnership([newTeacher.account.address]);

      await viem.assertions.revertWithCustomError(
        token.write.acceptOwnership({ account: student.account }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });

    it("moves the transfer policy along with ownership", async function () {
      const token = await deployToken();

      await token.write.rewardParticipation([student.account.address, 5n]);
      await token.write.transferOwnership([newTeacher.account.address]);
      await token.write.acceptOwnership({ account: newTeacher.account });

      // The old teacher is now just another address: sending to them is a peer transfer.
      await viem.assertions.revertWithCustomError(
        token.write.transfer([teacher.account.address, 1n], {
          account: student.account,
        }),
        token,
        "PeerTransferNotAllowed",
      );

      await token.write.transfer([newTeacher.account.address, 1n], {
        account: student.account,
      });
      assert.equal(await token.read.balanceOf([student.account.address]), 4n);
    });
  });
});
