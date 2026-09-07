import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, toHex } from "viem";

const MAX_SUPPLY = 1000n;
const BLOB = toHex(toBytes("encrypted-key-blob-v1"));
const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));
const TEACHER_NAME = "Ana Docente";
const OTHER_BLOB = toHex(toBytes("encrypted-key-blob-v2"));

function nameHash(name: string) {
  return keccak256(toBytes(name));
}

/**
 * A seat on a class roster is now bound to an encrypted keystore, not a name derived
 * key. `enroll` takes the seat and publishes the caller's ciphertext; `updateKeystore`
 * lets that same account re-encrypt under a new password without ever changing address;
 * `releaseSeat` is the teacher's only recovery path when a password is lost. Throughout,
 * `nameHash` is treated purely as a lookup index and `blob` as opaque bytes — the
 * contract verifies neither, by design (see the `Keystore` struct's doc comment).
 */
describe("CriptoClaseToken enrollment", async function () {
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

  async function deployWithClass() {
    const token = await deployToken();
    await token.write.createClass(["3ro B - Matematica", 50n, CODE, keccak256(toBytes("3ro B - Matematica")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
    return token;
  }

  describe("enrolling", function () {
    it("takes a seat and binds it to the caller's address", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");

      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      assert.equal(
        await token.read.isEnrolled([0n, student.account.address]),
        true,
      );

      const students = await token.read.getStudents([0n]);
      assert.equal(students.length, 1);
      assert.equal(students[0].name, "Juan Perez");
      assert.equal(
        getAddress(students[0].account),
        getAddress(student.account.address),
      );
      assert.equal(students[0].active, true);
    });

    it("publishes the blob so it can be read back through getKeystore", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");

      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      const keystore = await token.read.getKeystore([0n, hash]);
      assert.equal(keystore.exists, true);
      assert.equal(keystore.blob, BLOB);
      assert.equal(
        getAddress(keystore.account),
        getAddress(student.account.address),
      );
    });

    it("treats the blob as opaque bytes: any nonempty payload is accepted, unvalidated", async function () {
      // Not a gap — the contract deliberately never inspects the ciphertext's shape.
      // Its format, versioning, and integrity are the front end's business entirely.
      const token = await deployWithClass();
      const oddBlob = "0x00";

      await token.write.enroll([0n, nameHash("Juan Perez"), "Juan Perez", oddBlob], {
        account: student.account,
      });

      const keystore = await token.read.getKeystore([0n, nameHash("Juan Perez")]);
      assert.equal(keystore.blob, oddBlob);
    });

    it("announces every enrolment so the roster can be followed off-chain", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");

      await viem.assertions.emitWithArgs(
        token.write.enroll([0n, hash, "Juan Perez", BLOB], {
          account: student.account,
        }),
        token,
        "StudentEnrolled",
        [0n, getAddress(student.account.address), hash, "Juan Perez"],
      );
    });

    it("rejects an empty name", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.enroll([0n, nameHash(""), "", BLOB], {
          account: student.account,
        }),
        token,
        "StudentNameRequired",
      );
    });

    it("rejects an empty keystore blob", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.enroll([0n, nameHash("Juan Perez"), "Juan Perez", "0x"], {
          account: student.account,
        }),
        token,
        "StudentKeystoreRequired",
      );
    });

    it("refuses to let a second account claim the same name", async function () {
      // Unlike the old name-only registry, a name now doubles as the index into the
      // keystore map, so two accounts publishing under one name would collide.
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await viem.assertions.revertWithCustomError(
        token.write.enroll([0n, hash, "Juan Perez", OTHER_BLOB], {
          account: otherStudent.account,
        }),
        token,
        "NameAlreadyTaken",
      );
    });

    it("refuses to let the same account take a second seat under a different name", async function () {
      const token = await deployWithClass();
      await token.write.enroll(
        [0n, nameHash("Juan Perez"), "Juan Perez", BLOB],
        { account: student.account },
      );

      await viem.assertions.revertWithCustomError(
        token.write.enroll(
          [0n, nameHash("Juan Pereira"), "Juan Pereira", BLOB],
          { account: student.account },
        ),
        token,
        "AccountAlreadyEnrolled",
      );
    });

    it("rejects enrolling in a second class while already holding a seat in the first", async function () {
      // One address, one seat, contract-wide: without this, an account sitting in two
      // classes could bridge CCL from one class's supply into another's.
      const token = await deployWithClass();
      await token.write.createClass([
        "Class B",
        10n,
        CODE,
        keccak256(toBytes("Class B")),
        nameHash("Otra Docente"),
        "Otra Docente",
        BLOB,
      ]);
      await token.write.enroll(
        [0n, nameHash("Juan Perez"), "Juan Perez", BLOB],
        { account: student.account },
      );

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.enroll(
          [1n, nameHash("Juan en B"), "Juan en B", BLOB],
          { account: student.account },
        ),
        token,
        "AccountInAnotherClass",
        [getAddress(student.account.address), 0n],
      );
    });

    it("rejects enrolling in a class that does not exist", async function () {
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

    it("grants no tokens and no privileges", async function () {
      const token = await deployWithClass();

      await token.write.enroll(
        [0n, nameHash("Juan Perez"), "Juan Perez", BLOB],
        { account: student.account },
      );

      assert.equal(await token.read.balanceOf([student.account.address]), 0n);

      await viem.assertions.revertWithCustomError(
        token.write.rewardParticipation([0n, student.account.address, 1n], {
          account: student.account,
        }),
        token,
        "NotClassTeacher",
      );
    });
  });

  describe("updating a keystore", function () {
    async function deployWithEnrolledStudent() {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });
      return { token, hash };
    }

    it("republishes the key under a new password without changing the bound account", async function () {
      // This is the entire point of the design: the password authorises the change, but
      // the contract never has to see it, and the account a student signs in as stays put.
      const { token, hash } = await deployWithEnrolledStudent();

      await token.write.updateKeystore([0n, hash, OTHER_BLOB], {
        account: student.account,
      });

      const keystore = await token.read.getKeystore([0n, hash]);
      assert.equal(keystore.blob, OTHER_BLOB);
      assert.equal(
        getAddress(keystore.account),
        getAddress(student.account.address),
      );
    });

    it("announces the update so a signed-in session can tell the key rotated", async function () {
      const { token, hash } = await deployWithEnrolledStudent();

      await viem.assertions.emitWithArgs(
        token.write.updateKeystore([0n, hash, OTHER_BLOB], {
          account: student.account,
        }),
        token,
        "KeystoreUpdated",
        [0n, hash],
      );
    });

    it("only lets the seat's own account update it", async function () {
      const { token, hash } = await deployWithEnrolledStudent();

      await viem.assertions.revertWithCustomError(
        token.write.updateKeystore([0n, hash, OTHER_BLOB], {
          account: otherStudent.account,
        }),
        token,
        "NotSeatOwner",
      );
    });

    it("rejects an empty replacement blob", async function () {
      const { token, hash } = await deployWithEnrolledStudent();

      await viem.assertions.revertWithCustomError(
        token.write.updateKeystore([0n, hash, "0x"], {
          account: student.account,
        }),
        token,
        "StudentKeystoreRequired",
      );
    });

    it("rejects a name that was never enrolled", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.updateKeystore(
          [0n, nameHash("Nobody"), OTHER_BLOB],
          { account: student.account },
        ),
        token,
        "SeatNotFound",
      );
    });

    it("rejects a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.updateKeystore(
          [99n, nameHash("Juan Perez"), OTHER_BLOB],
          { account: student.account },
        ),
        token,
        "ClassNotFound",
      );
    });
  });

  describe("releasing a seat", function () {
    it("marks the roster seat inactive without deleting it", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await token.write.releaseSeat([0n, hash]);

      const students = await token.read.getStudents([0n]);
      assert.equal(students.length, 1);
      assert.equal(students[0].active, false);
      assert.equal(
        getAddress(students[0].account),
        getAddress(student.account.address),
      );
    });

    it("clears enrolment and frees the name for a fresh enroll", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await token.write.releaseSeat([0n, hash]);

      assert.equal(
        await token.read.isEnrolled([0n, student.account.address]),
        false,
      );
      assert.equal((await token.read.getKeystore([0n, hash])).exists, false);

      // A different account may now claim the freed name — the classic recovery path
      // for a lost password, and also the answer to a student who took someone else's.
      await token.write.enroll([0n, hash, "Juan Perez", OTHER_BLOB], {
        account: otherStudent.account,
      });
      assert.equal(
        await token.read.isEnrolled([0n, otherStudent.account.address]),
        true,
      );
    });

    it("leaves the released account's balance stranded, as documented", async function () {
      // Not a bug: nobody, including the teacher, can decrypt a lost keystore. The
      // balance sits on an address nothing can sign for again, and the classroom's
      // recovery path is to mint the participations again onto the new seat.
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });
      await token.write.rewardParticipation([0n, student.account.address, 5n]);

      await token.write.releaseSeat([0n, hash]);

      assert.equal(await token.read.balanceOf([student.account.address]), 5n);

      // The freshly enrolled replacement starts from zero, not from the old balance.
      await token.write.enroll([0n, hash, "Juan Perez", OTHER_BLOB], {
        account: otherStudent.account,
      });
      assert.equal(
        await token.read.balanceOf([otherStudent.account.address]),
        0n,
      );
    });

    it("frees the address to enrol in a different class after the seat is released", async function () {
      // releaseSeat clears `_classOfStudent` along with the roster entry, so the one
      // seat this address holds contract-wide is genuinely freed, not just this seat.
      const token = await deployWithClass();
      await token.write.createClass([
        "Class B",
        10n,
        CODE,
        keccak256(toBytes("Class B")),
        nameHash("Otra Docente"),
        "Otra Docente",
        BLOB,
      ]);
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await token.write.releaseSeat([0n, hash]);

      await token.write.enroll(
        [1n, nameHash("Juan en B"), "Juan en B", BLOB],
        { account: student.account },
      );

      assert.equal(
        await token.read.isEnrolled([1n, student.account.address]),
        true,
      );
    });

    it("announces the release along with the account it displaced", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await viem.assertions.emitWithArgs(
        token.write.releaseSeat([0n, hash]),
        token,
        "SeatReleased",
        [0n, hash, getAddress(student.account.address)],
      );
    });

    it("only lets the teacher release a seat", async function () {
      const token = await deployWithClass();
      const hash = nameHash("Juan Perez");
      await token.write.enroll([0n, hash, "Juan Perez", BLOB], {
        account: student.account,
      });

      await viem.assertions.revertWithCustomError(
        token.write.releaseSeat([0n, hash], { account: student.account }),
        token,
        "NotClassTeacher",
      );
    });

    it("rejects a name that was never enrolled", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.releaseSeat([0n, nameHash("Nobody")]),
        token,
        "SeatNotFound",
      );
    });

    it("rejects a class that does not exist", async function () {
      const token = await deployToken();

      await viem.assertions.revertWithCustomError(
        token.write.releaseSeat([99n, nameHash("Juan Perez")]),
        token,
        "ClassNotFound",
      );
    });
  });

  describe("roster and lookups", function () {
    it("keeps seat positions stable as students join", async function () {
      const token = await deployWithClass();

      await token.write.enroll(
        [0n, nameHash("Juan Perez"), "Juan Perez", BLOB],
        { account: student.account },
      );
      await token.write.enroll(
        [0n, nameHash("Ana Gomez"), "Ana Gomez", BLOB],
        { account: otherStudent.account },
      );

      const students = await token.read.getStudents([0n]);
      assert.equal(students.length, 2);
      assert.equal(students[0].name, "Juan Perez");
      assert.equal(students[1].name, "Ana Gomez");
    });

    it("keeps rosters of different classes apart", async function () {
      const token = await deployToken();
      await token.write.createClass(["Class A", 10n, CODE, keccak256(toBytes("Class A")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);
      await token.write.createClass(["Class B", 10n, CODE, keccak256(toBytes("Class B")), nameHash(TEACHER_NAME), TEACHER_NAME, BLOB]);

      await token.write.enroll(
        [0n, nameHash("Juan Perez"), "Juan Perez", BLOB],
        { account: student.account },
      );

      assert.equal((await token.read.getStudents([0n])).length, 1);
      assert.equal((await token.read.getStudents([1n])).length, 0);
      assert.equal(
        await token.read.isEnrolled([1n, student.account.address]),
        false,
      );
    });
  });
});
