import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, toHex } from "viem";

const MAX_SUPPLY = 1000n;
const BLOB = toHex(toBytes("encrypted-key-blob-v1"));
const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));
const TEACHER_NAME = "Ana Docente";

function nameHash(name: string) {
  return keccak256(toBytes(name));
}

/**
 * A single deployment now hosts many classes. Each one carries its own roster, its own
 * catalog, and — the sharpest edge of the redesign — its own supply cap tracked by a
 * `minted` counter that only ever grows. That counter, not `totalSupply()`, is what a
 * class's cap is checked against, so burning a reward away does not reopen room to mint.
 * This file pins that behaviour down, along with the class lifecycle around it.
 */
describe("CriptoClaseToken classes", async function () {
  const { viem } = await network.create();
  const [teacher, student, otherStudent] = await viem.getWalletClients();

  async function deployToken(maxSupply: bigint = MAX_SUPPLY) {
    const token = await viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      maxSupply,
    ]);
    // The deployer is the admin; enabling one invite code lets a teacher open a class.
    await token.write.setClassCode([CODE_HASH, true]);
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

  describe("creating a class", function () {
    it("opens a class with the requested name and cap", async function () {
      const token = await deployToken();

      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      assert.equal(await token.read.classCount(), 1n);

      const class_ = await token.read.getClass([0n]);
      assert.equal(class_.name, "3ro B - Matematica");
      assert.equal(class_.cap, 50n);
      assert.equal(class_.minted, 0n);
      assert.equal(class_.open, true);
    });

    it("assigns ids in creation order and keeps them stable", async function () {
      const token = await deployToken();

      await token.write.createClass(["Class A", 10n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 20n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      const classes = await token.read.getClasses();
      assert.equal(classes.length, 2);
      assert.equal(classes[0].name, "Class A");
      assert.equal(classes[1].name, "Class B");
    });

    it("announces every new class so it can be listed off-chain", async function () {
      const token = await deployToken();

      await viem.assertions.emitWithArgs(
        token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]),
        token,
        "ClassCreated",
        [0n, getAddress(teacher.account.address), "3ro B - Matematica", 50n],
      );
    });

    it("rejects opening a class without a valid invite code", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createClass([
          "3ro B - Matematica",
          50n,
          "wrong-code",
          keccak256(toBytes("3ro B - Matematica")),
          nameHash(TEACHER_NAME),
          TEACHER_NAME,
          BLOB,
        ]),
        token,
        "InvalidClassCode",
      );
    });

    it("lets anyone with the code open a class and makes them its teacher", async function () {
      const token = await deployToken();

      // No special role required — the invite code is the only gate. Whoever opens the
      // class becomes its teacher, so a non-admin account like `student` can now do this.
      await token.write.createClass(
        [
          "3ro B - Matematica",
          50n,
          CODE,
          keccak256(toBytes("3ro B - Matematica")),
          nameHash("Otra Docente"),
          "Otra Docente",
          BLOB,
        ],
        { account: student.account },
      );

      assert.equal(
        getAddress(await token.read.teacherOf([0n])),
        getAddress(student.account.address),
      );
    });

    it("rejects a class with no name", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createClass(["", 50n, CODE, keccak256(toBytes("")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]),
        token,
        "ClassNameRequired",
      );
    });

    it("rejects a class with no cap", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createClass(["3ro B - Matematica", 0n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]),
        token,
        "ClassCapMustBePositive",
      );
    });

    it("rejects a second class that reuses a name hash, so a link resolves to one class", async function () {
      const token = await deployToken();
      const takenName = keccak256(toBytes("3ro-b-matematica"));

      await token.write.createClass(["3ro B", 50n, CODE, takenName, nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      // A different teacher, a different display name — but the same slugged name hash.
      await viem.assertions.revertWithCustomError(
        token.write.createClass(["3ro B otra", 50n, CODE, takenName, nameHash("Otro Doc"), "Otro Doc", BLOB], {
          account: student.account,
        }),
        token,
        "ClassNameAlreadyTaken",
      );
    });

    it("resolves a class name hash back to its id, and reports an unknown name as absent", async function () {
      const token = await deployToken();
      const nameA = keccak256(toBytes("class-a"));
      const nameB = keccak256(toBytes("class-b"));

      await token.write.createClass(["Class A", 10n, CODE, nameA, nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 10n, CODE, nameB, nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      assert.deepEqual(await token.read.classByNameHash([nameA]), [true, 0n]);
      assert.deepEqual(await token.read.classByNameHash([nameB]), [true, 1n]);
      assert.deepEqual(
        await token.read.classByNameHash([keccak256(toBytes("does-not-exist"))]),
        [false, 0n],
      );
    });
  });

  describe("opening and closing a class", function () {
    it("stops new enrolment once a class is closed", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      await token.write.setClassOpen([0n, false]);

      await viem.assertions.revertWithCustomError(
        token.write.enroll([0n, nameHash("Juan Perez"), "Juan Perez", BLOB], {
          account: student.account,
        }),
        token,
        "ClassClosed",
      );
    });

    it("lets enrolment resume once the class reopens", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.setClassOpen([0n, false]);

      await token.write.setClassOpen([0n, true]);
      await enroll(token, 0n, student.account, "Juan Perez");

      assert.equal(
        await token.read.isEnrolled([0n, student.account.address]),
        true,
      );
    });

    it("announces the change so the front end can reflect it", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      await viem.assertions.emitWithArgs(
        token.write.setClassOpen([0n, false]),
        token,
        "ClassOpenChanged",
        [0n, false],
      );
    });

    it("only lets the teacher open or close a class", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      await viem.assertions.revertWithCustomError(
        token.write.setClassOpen([0n, false], { account: student.account }),
        token,
        "NotClassTeacher",
      );
    });

    it("does not freeze a class that is already closed: enrolled students keep earning and redeeming", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 0n, student.account, "Juan Perez");
      await token.write.createReward([0n, "Bonus", 5n, 1n]);

      await token.write.setClassOpen([0n, false]);

      // Closing only turns away new seats; it says nothing about students already in.
      await token.write.rewardParticipation([0n, student.account.address, 5n]);
      await token.write.redeem([0n], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
    });
  });

  describe("ClassNotFound guards every function that takes a classId", function () {
    it("rejects setClassOpen for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.setClassOpen([99n, true]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects enroll for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.enroll(
          [99n, nameHash("Juan Perez"), "Juan Perez", BLOB],
          { account: student.account },
        ),
        token,
        "ClassNotFound",
      );
    });

    it("rejects updateKeystore for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.updateKeystore([99n, nameHash("Juan Perez"), BLOB], {
          account: student.account,
        }),
        token,
        "ClassNotFound",
      );
    });

    it("rejects releaseSeat for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.releaseSeat([99n, nameHash("Juan Perez")]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects rewardParticipation for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([99n, student.account.address, 1n]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects createReward for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.createReward([99n, "Bonus", 5n, 1n]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects getClass for a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.read.getClass([99n]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects the lookup views too, rather than answering about nothing", async function () {
      // The views guard the classId exactly as the state-changing functions do, and
      // getKeystore is the reason why. An empty keystore means "this name is free, go
      // ahead and take it"; returning that for a class that does not exist would send a
      // student off to pick a password, only to hit a raw revert when they enrolled.
      // "No such class" and "no such name" are different answers and must stay different.
      const token = await deployToken();

      for (const read of [
        () => token.read.getStudents([99n]),
        () => token.read.isEnrolled([99n, student.account.address]),
        () => token.read.getKeystore([99n, nameHash("Juan Perez")]),
        () => token.read.getRewards([99n]),
        () => token.read.getRedemptions([99n]),
      ]) {
        await viem.assertions.revertWithCustomError(
          read(),
          token,
          "ClassNotFound",
        );
      }
    });
  });

  describe("per-class supply cap", function () {
    it("mints up to the cap and rejects the next unit", async function () {
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 5n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 0n, student.account, "Juan Perez");

      await token.write.rewardParticipation([0n, student.account.address, 5n]);
      assert.equal((await token.read.getClass([0n])).minted, 5n);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n]),
        token,
        "ClassCapExceeded",
      );
    });

    it("keeps counting burned tokens toward the cap, unlike ERC20Capped", async function () {
      // This is the deliberate difference the contract documents: `minted` never falls
      // when a redemption burns tokens, so a class that hit its cap stays capped even
      // after every token it ever issued has been spent back out of existence.
      const token = await deployToken();
      await token.write.createClass(["3ro B - Matematica", 2n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 0n, student.account, "Juan Perez");
      await token.write.createReward([0n, "Bonus", 2n, 1n]);

      await token.write.rewardParticipation([0n, student.account.address, 2n]);
      await token.write.redeem([0n], { account: student.account });

      // Plain ERC20Capped would allow this: totalSupply() is back to zero. This class
      // must not, because it already issued its full allotment of participations.
      assert.equal(await token.read.totalSupply(), 0n);
      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n]),
        token,
        "ClassCapExceeded",
      );
    });

    it("keeps each class's cap independent of the others", async function () {
      const token = await deployToken();
      await token.write.createClass(["Class A", 1n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 5n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await enroll(token, 0n, student.account, "Student A");
      await enroll(token, 1n, otherStudent.account, "Student B");

      await token.write.rewardParticipation([0n, student.account.address, 1n]);
      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n]),
        token,
        "ClassCapExceeded",
      );

      // Class A running out of room says nothing about class B.
      await token.write.rewardParticipation([
        1n,
        otherStudent.account.address,
        5n,
      ]);
      assert.equal(
        await token.read.balanceOf([otherStudent.account.address]),
        5n,
      );
    });
  });
});
