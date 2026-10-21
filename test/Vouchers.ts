import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, keccak256, toBytes, toHex, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

// The dApp's own signing code, not a test re-implementation: if its digest ever drifts from
// the contract's, a claim signed here stops verifying and these tests fail.
import {
  signVoucherClaim,
  VOUCHER_DOMAIN_NAME,
  VOUCHER_DOMAIN_VERSION,
  VOUCHER_TYPES,
} from "@/lib/voucherKeys";

const MAX_SUPPLY = 1000n;
const BLOB = toHex(toBytes("encrypted-key-blob-v1"));
const CODE = "colegio-2026";
const CODE_HASH = keccak256(toBytes(CODE));
const TEACHER_NAME = "Ana Docente";
const CLASS_NAME = "3ro B - Matematica";

/// EIP-170 deployed-bytecode ceiling. The contract measured 15,194 bytes before vouchers
/// were added, so this guard exists to fail loudly if the voucher feature (EIP-712, ECDSA,
/// struct-array views) ever pushes the contract past what the chain will accept.
const BYTECODE_LIMIT = 24_576;

function nameHash(name: string) {
  return keccak256(toBytes(name));
}

/// A card is just a fresh secp256k1 key; only its address ever reaches the chain.
function newCards(n: number) {
  return Array.from({ length: n }, () => privateKeyToAddress(generatePrivateKey()));
}

function blobFor(i: number) {
  return toHex(toBytes(`card-blob-${i}`));
}

describe("CriptoClaseToken vouchers", async function () {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [teacher, otherTeacher, stranger, student, classmate] = await viem.getWalletClients();

  async function deployToken() {
    const token = await viem.deployContract("CriptoClaseToken", [
      teacher.account.address,
      MAX_SUPPLY,
    ]);
    await token.write.setClassCode([CODE_HASH, true]);
    return token;
  }

  /// One class (id 0) run by `teacher`.
  async function deployWithClass() {
    const token = await deployToken();
    await token.write.createClass([
      CLASS_NAME,
      100n,
      CODE,
      keccak256(toBytes(CLASS_NAME)),
      nameHash(TEACHER_NAME),
      TEACHER_NAME,
      BLOB,
    ]);
    return token;
  }

  /// A card at `round` 1 in class 0, a funded teacher, and `student` enrolled in class 0.
  async function deployWithActiveCard() {
    const token = await deployWithClass();
    const cardKey = generatePrivateKey();
    const card = privateKeyToAddress(cardKey);
    await token.write.registerVouchers([0n, [card], [BLOB]]);
    await token.write.setVoucherActive([card, true]);
    await token.write.enroll([0n, nameHash("Juan Perez"), "Juan Perez", BLOB], {
      account: student.account,
    });
    return { token, cardKey, card };
  }

  /// A claim signed by the card key for `claimer`, bound to `token` on this chain unless a
  /// field is overridden.
  async function signClaim(
    token: { address: `0x${string}` },
    cardKey: `0x${string}`,
    fields: Partial<{
      claimer: `0x${string}`;
      round: bigint;
      classId: bigint;
      chainId: number;
      contract: `0x${string}`;
    }> = {},
  ) {
    return signVoucherClaim({
      cardKey,
      chainId: fields.chainId ?? (await publicClient.getChainId()),
      contract: fields.contract ?? token.address,
      claimer: fields.claimer ?? student.account.address,
      round: fields.round ?? 1n,
      classId: fields.classId ?? 0n,
    });
  }

  describe("deployability", function () {
    it("keeps the deployed bytecode under the 24,576 byte limit", async function () {
      const token = await deployToken();
      const code = await publicClient.getCode({ address: token.address });

      const bytes = (code!.length - 2) / 2;
      assert.ok(bytes > 0, "contract has code");
      assert.ok(
        bytes <= BYTECODE_LIMIT,
        `deployed bytecode is ${bytes} bytes, limit ${BYTECODE_LIMIT}`,
      );
    });
  });

  describe("registering cards", function () {
    it("registers 20 cards in one transaction, inactive and at round 0", async function () {
      const token = await deployWithClass();
      const cards = newCards(20);
      const blobs = cards.map((_, i) => blobFor(i));

      await token.write.registerVouchers([0n, cards, blobs]);

      const [addresses, vouchers] = await token.read.getVouchers([0n]);
      assert.equal(addresses.length, 20);
      assert.equal(vouchers.length, 20);
      for (let i = 0; i < 20; i++) {
        assert.equal(addresses[i], getAddress(cards[i]));
        assert.equal(vouchers[i].classId, 0n);
        assert.equal(vouchers[i].round, 0n);
        assert.equal(vouchers[i].active, false);
        assert.equal(vouchers[i].exists, true);
        assert.equal(vouchers[i].blob, blobs[i]);
      }
    });

    it("emits one VoucherRegistered per card, in order", async function () {
      const token = await deployWithClass();
      const cards = newCards(3);
      const blobs = cards.map((_, i) => blobFor(i));

      const hash = await token.write.registerVouchers([0n, cards, blobs]);
      await publicClient.waitForTransactionReceipt({ hash });

      const events = await publicClient.getContractEvents({
        address: token.address,
        abi: token.abi,
        eventName: "VoucherRegistered",
        args: { classId: 0n },
        fromBlock: 0n,
      });
      assert.equal(events.length, 3);
      for (let i = 0; i < 3; i++) {
        assert.equal(events[i].args.classId, 0n);
        assert.equal(events[i].args.card, getAddress(cards[i]));
      }
    });

    it("keeps cards of different classes apart", async function () {
      const token = await deployWithClass();
      await token.write.createClass(
        ["Other class", 10n, CODE, keccak256(toBytes("Other class")), nameHash("Otro Docente"), "Otro Docente", BLOB],
        { account: otherTeacher.account },
      );
      const mine = newCards(2);
      const theirs = newCards(3);

      await token.write.registerVouchers([0n, mine, mine.map((_, i) => blobFor(i))]);
      await token.write.registerVouchers([1n, theirs, theirs.map((_, i) => blobFor(i))], {
        account: otherTeacher.account,
      });

      const [a0] = await token.read.getVouchers([0n]);
      const [a1, v1] = await token.read.getVouchers([1n]);
      assert.deepEqual(a0, mine.map((c) => getAddress(c)));
      assert.deepEqual(a1, theirs.map((c) => getAddress(c)));
      assert.equal(v1[0].classId, 1n);
    });

    it("returns an empty list for a class with no cards", async function () {
      const token = await deployWithClass();
      const [addresses, vouchers] = await token.read.getVouchers([0n]);
      // The class exists and has simply never registered a card.
      assert.equal(await token.read.classCount(), 1n);
      assert.equal(addresses.length, 0);
      assert.equal(vouchers.length, 0);
    });

    it("rejects a caller who is not the class teacher", async function () {
      const token = await deployWithClass();
      const cards = newCards(1);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([0n, cards, [BLOB]], { account: stranger.account }),
        token,
        "NotClassTeacher",
        [0n, getAddress(stranger.account.address)],
      );
    });

    it("checks the caller before validating the batch", async function () {
      const token = await deployWithClass();

      // An empty batch is invalid, but a stranger must be told they are not the teacher.
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([0n, [], []], { account: stranger.account }),
        token,
        "NotClassTeacher",
        [0n, getAddress(stranger.account.address)],
      );
    });

    it("rolls the whole batch back when a later card is invalid", async function () {
      const token = await deployWithClass();
      const good = newCards(2);

      await viem.assertions.revertWithCustomError(
        token.write.registerVouchers([0n, [...good, zeroAddress], [BLOB, BLOB, BLOB]]),
        token,
        "VoucherCardRequired",
      );

      for (const card of good) {
        assert.equal((await token.read.getVoucher([card])).exists, false);
      }
      const [addresses] = await token.read.getVouchers([0n]);
      assert.equal(addresses.length, 0);
    });

    it("rejects an unknown class", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.registerVouchers([7n, newCards(1), [BLOB]]),
        token,
        "ClassNotFound",
      );
    });

    it("rejects an empty batch", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.registerVouchers([0n, [], []]),
        token,
        "VoucherBatchEmpty",
      );
    });

    it("rejects mismatched address and blob counts", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([0n, newCards(2), [BLOB]]),
        token,
        "VoucherBatchLengthMismatch",
        [2n, 1n],
      );
    });

    it("rejects the zero address as a card", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.registerVouchers([0n, [zeroAddress], [BLOB]]),
        token,
        "VoucherCardRequired",
      );
    });

    it("rejects a card with an empty key blob", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.write.registerVouchers([0n, newCards(1), ["0x"]]),
        token,
        "VoucherKeystoreRequired",
      );
    });

    it("rejects a card repeated inside one batch", async function () {
      const token = await deployWithClass();
      const [card] = newCards(1);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([0n, [card, card], [BLOB, BLOB]]),
        token,
        "VoucherAlreadyRegistered",
        [getAddress(card)],
      );
    });

    it("rejects a card registered in an earlier batch and never overwrites it", async function () {
      const token = await deployWithClass();
      const [card] = newCards(1);
      await token.write.registerVouchers([0n, [card], [blobFor(1)]]);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([0n, [card], [blobFor(2)]]),
        token,
        "VoucherAlreadyRegistered",
        [getAddress(card)],
      );

      const voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.blob, blobFor(1));
    });

    it("rejects a card already registered under another class", async function () {
      const token = await deployWithClass();
      await token.write.createClass(
        ["Other class", 10n, CODE, keccak256(toBytes("Other class")), nameHash("Otro Docente"), "Otro Docente", BLOB],
        { account: otherTeacher.account },
      );
      const [card] = newCards(1);
      await token.write.registerVouchers([0n, [card], [BLOB]]);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.registerVouchers([1n, [card], [BLOB]], { account: otherTeacher.account }),
        token,
        "VoucherAlreadyRegistered",
        [getAddress(card)],
      );
    });
  });

  describe("activating and deactivating", function () {
    async function withCard() {
      const token = await deployWithClass();
      const [card] = newCards(1);
      await token.write.registerVouchers([0n, [card], [BLOB]]);
      return { token, card };
    }

    it("activates a card and bumps its round", async function () {
      const { token, card } = await withCard();

      await token.write.setVoucherActive([card, true]);

      const voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.active, true);
      assert.equal(voucher.round, 1n);
    });

    it("keeps the round on deactivation and bumps it again only on the next activation", async function () {
      const { token, card } = await withCard();

      await token.write.setVoucherActive([card, true]);
      await token.write.setVoucherActive([card, false]);

      let voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.active, false);
      assert.equal(voucher.round, 1n);

      await token.write.setVoucherActive([card, true]);

      voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.active, true);
      assert.equal(voucher.round, 2n);
    });

    it("emits VoucherActiveChanged with the resulting round", async function () {
      const { token, card } = await withCard();

      await viem.assertions.emitWithArgs(
        token.write.setVoucherActive([card, true]),
        token,
        "VoucherActiveChanged",
        [getAddress(card), 0n, true, 1n],
      );
      await viem.assertions.emitWithArgs(
        token.write.setVoucherActive([card, false]),
        token,
        "VoucherActiveChanged",
        [getAddress(card), 0n, false, 1n],
      );
    });

    it("rejects setting a state the card is already in", async function () {
      const { token, card } = await withCard();

      // Inactive -> inactive.
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([card, false]),
        token,
        "VoucherStateUnchanged",
        [getAddress(card), false],
      );

      await token.write.setVoucherActive([card, true]);

      // Active -> active must not double-bump the round.
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([card, true]),
        token,
        "VoucherStateUnchanged",
        [getAddress(card), true],
      );
      assert.equal((await token.read.getVoucher([card])).round, 1n);
    });

    it("rejects a caller who is not the card's class teacher", async function () {
      const { token, card } = await withCard();

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([card, true], { account: stranger.account }),
        token,
        "NotClassTeacher",
        [0n, getAddress(stranger.account.address)],
      );
      assert.equal((await token.read.getVoucher([card])).active, false);
    });

    it("checks the caller before the state change is validated", async function () {
      const { token, card } = await withCard();

      // The card is already inactive, so this is a no-op request -- but not the stranger's call.
      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([card, false], { account: stranger.account }),
        token,
        "NotClassTeacher",
        [0n, getAddress(stranger.account.address)],
      );
    });

    it("rejects a teacher of a different class", async function () {
      const { token, card } = await withCard();
      await token.write.createClass(
        ["Other class", 10n, CODE, keccak256(toBytes("Other class")), nameHash("Otro Docente"), "Otro Docente", BLOB],
        { account: otherTeacher.account },
      );

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([card, true], { account: otherTeacher.account }),
        token,
        "NotClassTeacher",
        [0n, getAddress(otherTeacher.account.address)],
      );
    });

    it("rejects an unknown card", async function () {
      const token = await deployWithClass();
      const [unknown] = newCards(1);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.setVoucherActive([unknown, true]),
        token,
        "VoucherNotFound",
        [getAddress(unknown)],
      );
    });
  });

  describe("reading cards", function () {
    it("returns one card with its class, round, state and blob", async function () {
      const token = await deployWithClass();
      const [card] = newCards(1);
      await token.write.registerVouchers([0n, [card], [blobFor(9)]]);
      await token.write.setVoucherActive([card, true]);

      const voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.exists, true);
      assert.equal(voucher.classId, 0n);
      assert.equal(voucher.round, 1n);
      assert.equal(voucher.active, true);
      assert.equal(voucher.blob, blobFor(9));
    });

    it("reports an unregistered card as non-existent instead of reverting", async function () {
      const token = await deployWithClass();
      const [unknown] = newCards(1);

      const voucher = await token.read.getVoucher([unknown]);
      assert.equal(voucher.exists, false);
      assert.equal(voucher.blob, "0x");
    });

    it("reflects activation in the class listing", async function () {
      const token = await deployWithClass();
      const cards = newCards(2);
      await token.write.registerVouchers([0n, cards, cards.map((_, i) => blobFor(i))]);
      await token.write.setVoucherActive([cards[1], true]);

      const [, vouchers] = await token.read.getVouchers([0n]);
      assert.equal(vouchers[0].active, false);
      assert.equal(vouchers[1].active, true);
      assert.equal(vouchers[1].round, 1n);
    });

    it("rejects listing an unknown class", async function () {
      const token = await deployWithClass();

      await viem.assertions.revertWithCustomError(
        token.read.getVouchers([5n]),
        token,
        "ClassNotFound",
      );
    });
  });
  describe("claiming a card", function () {
    it("moves 1 CCL from the teacher to the claimer and switches the card off", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey);
      const supplyBefore = await token.read.totalSupply();

      await token.write.claimVoucher([card, signature], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
      assert.equal(await token.read.balanceOf([teacher.account.address]), 99n);
      assert.equal(await token.read.totalSupply(), supplyBefore);
      const voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.active, false);
      assert.equal(voucher.round, 1n);
    });

    it("emits VoucherClaimed with the class, card, claimer and round", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey);

      await viem.assertions.emitWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "VoucherClaimed",
        [0n, getAddress(card), getAddress(student.account.address), 1n],
      );
    });

    it("rejects an unregistered card even though a zero classId is a valid class", async function () {
      const { token } = await deployWithActiveCard();
      const strayKey = generatePrivateKey();
      const stray = privateKeyToAddress(strayKey);
      const signature = await signClaim(token, strayKey);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([stray, signature], { account: student.account }),
        token,
        "VoucherNotFound",
        [getAddress(stray)],
      );
      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
    });

    it("rejects replaying the same signature after a successful claim", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey);
      await token.write.claimVoucher([card, signature], { account: student.account });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "VoucherNotActive",
        [getAddress(card)],
      );
      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });

    it("rejects a card the teacher switched off", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.setVoucherActive([card, false]);
      const signature = await signClaim(token, cardKey);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "VoucherNotActive",
        [getAddress(card)],
      );
    });

    it("lets only the first of two students holding the same activation claim", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.enroll([0n, nameHash("Maria Gomez"), "Maria Gomez", BLOB], {
        account: classmate.account,
      });
      const first = await signClaim(token, cardKey);
      const second = await signClaim(token, cardKey, { claimer: classmate.account.address });

      await token.write.claimVoucher([card, first], { account: student.account });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, second], { account: classmate.account }),
        token,
        "VoucherNotActive",
        [getAddress(card)],
      );
      assert.equal(await token.read.balanceOf([classmate.account.address]), 0n);
    });

    it("rejects a claimer who is not enrolled in the card's class", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey, { claimer: stranger.account.address });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: stranger.account }),
        token,
        "NotEnrolled",
        [0n, getAddress(stranger.account.address)],
      );
      assert.equal((await token.read.getVoucher([card])).active, true);
    });

    it("rejects a student who is enrolled in a different class", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.createClass(
        ["Other class", 10n, CODE, keccak256(toBytes("Other class")), nameHash("Otro Docente"), "Otro Docente", BLOB],
        { account: otherTeacher.account },
      );
      await token.write.enroll([1n, nameHash("Maria Gomez"), "Maria Gomez", BLOB], {
        account: classmate.account,
      });
      const signature = await signClaim(token, cardKey, { claimer: classmate.account.address });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: classmate.account }),
        token,
        "NotEnrolled",
        [0n, getAddress(classmate.account.address)],
      );
    });

    it("rejects a student whose seat the teacher released", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.releaseSeat([0n, nameHash("Juan Perez")]);
      const signature = await signClaim(token, cardKey);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "NotEnrolled",
        [0n, getAddress(student.account.address)],
      );
    });

    it("still pays when the class is closed to new enrolments", async function () {
      // Decision: closing a class only stops new seats. Students already on the roster keep
      // earning, and a card is one more way of earning.
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.setClassOpen([0n, false]);
      const signature = await signClaim(token, cardKey);

      await token.write.claimVoucher([card, signature], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });
  });

  describe("claim signatures", function () {
    it("rejects a signature made by a key other than the card's", async function () {
      const { token, card } = await deployWithActiveCard();
      const impostor = privateKeyToAccount(generatePrivateKey());

      // The exact message the contract rebuilds for the REAL card, signed by the wrong key.
      const signature = await impostor.signTypedData({
        domain: {
          name: VOUCHER_DOMAIN_NAME,
          version: VOUCHER_DOMAIN_VERSION,
          chainId: await publicClient.getChainId(),
          verifyingContract: token.address,
        },
        types: VOUCHER_TYPES,
        primaryType: "VoucherClaim",
        message: {
          card,
          claimer: student.account.address,
          round: 1n,
          classId: 0n,
        },
      });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "InvalidVoucherSignature",
        [getAddress(card), getAddress(impostor.address)],
      );
      assert.equal((await token.read.getVoucher([card])).active, true);
    });

    it("rejects a signature made for a different claimer", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.enroll([0n, nameHash("Maria Gomez"), "Maria Gomez", BLOB], {
        account: classmate.account,
      });
      // Signed for `student`, but submitted by an enrolled classmate who copied it.
      const signature = await signClaim(token, cardKey, { claimer: student.account.address });

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, signature], { account: classmate.account }),
        token,
        "InvalidVoucherSignature",
      );
      assert.equal(await token.read.balanceOf([classmate.account.address]), 0n);
    });

    it("rejects a signature from an earlier activation round", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const oldSignature = await signClaim(token, cardKey, { round: 1n });
      await token.write.setVoucherActive([card, false]);
      await token.write.setVoucherActive([card, true]);

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, oldSignature], { account: student.account }),
        token,
        "InvalidVoucherSignature",
      );

      // The fresh activation is claimable with a signature over round 2.
      const fresh = await signClaim(token, cardKey, { round: 2n });
      await token.write.claimVoucher([card, fresh], { account: student.account });
      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });

    it("rejects a signature that names a different class", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey, { classId: 1n });

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "InvalidVoucherSignature",
      );
    });

    it("rejects a signature made for another chain", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey, {
        chainId: (await publicClient.getChainId()) + 1,
      });

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "InvalidVoucherSignature",
      );
    });

    it("rejects a signature made for another contract", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const other = await deployToken();
      const signature = await signClaim(token, cardKey, { contract: other.address });

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "InvalidVoucherSignature",
      );
    });

    it("rejects a signature of the wrong length", async function () {
      const { token, card } = await deployWithActiveCard();

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, "0x1234"], { account: student.account }),
        token,
        "ECDSAInvalidSignatureLength",
        [2n],
      );
    });

    it("rejects the high-s twin of a valid signature and leaves the card claimable", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      const signature = await signClaim(token, cardKey);

      // Malleate: s' = n - s, flip v between 27 and 28. Same signer, different bytes.
      const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
      const s = BigInt(`0x${signature.slice(66, 130)}`);
      const v = parseInt(signature.slice(130, 132), 16);
      const twin = `0x${signature.slice(2, 66)}${(N - s).toString(16).padStart(64, "0")}${(
        v === 27 ? 28 : 27
      ).toString(16)}` as `0x${string}`;

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, twin], { account: student.account }),
        token,
        "ECDSAInvalidSignatureS",
        [toHex(N - s, { size: 32 })],
      );
      assert.equal((await token.read.getVoucher([card])).active, true);

      await token.write.claimVoucher([card, signature], { account: student.account });
      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });

    it("rejects an all-zero signature", async function () {
      const { token, card } = await deployWithActiveCard();

      await viem.assertions.revertWithCustomError(
        token.write.claimVoucher([card, `0x${"00".repeat(65)}`], { account: student.account }),
        token,
        "ECDSAInvalidSignature",
      );
    });
  });

  describe("claim funding and transfer policy", function () {
    it("reverts when the teacher has no balance and leaves the card switched on", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      // The teacher pays their whole allocation out, so the class has nothing left to give.
      await token.write.transfer([stranger.account.address, 100n]);
      const signature = await signClaim(token, cardKey);

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.claimVoucher([card, signature], { account: student.account }),
        token,
        "ERC20InsufficientBalance",
        [getAddress(teacher.account.address), 0n, 1n],
      );
      const voucher = await token.read.getVoucher([card]);
      assert.equal(voucher.active, true);
      assert.equal(await token.read.balanceOf([student.account.address]), 0n);
    });

    it("can be claimed once the teacher is funded again", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.transfer([stranger.account.address, 100n]);
      const signature = await signClaim(token, cardKey);
      await token.write.fundClass([0n, 5n]);

      await token.write.claimVoucher([card, signature], { account: student.account });

      assert.equal(await token.read.balanceOf([student.account.address]), 1n);
    });

    it("keeps peer transfers restricted: a claimed coin cannot be sent to a stranger", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.claimVoucher([card, await signClaim(token, cardKey)], {
        account: student.account,
      });

      await viem.assertions.revertWithCustomErrorWithArgs(
        token.write.transfer([stranger.account.address, 1n], { account: student.account }),
        token,
        "PeerTransferNotAllowed",
        [getAddress(student.account.address), getAddress(stranger.account.address)],
      );
    });

    it("pays each activation once: a re-activated card pays a second time", async function () {
      const { token, cardKey, card } = await deployWithActiveCard();
      await token.write.claimVoucher([card, await signClaim(token, cardKey, { round: 1n })], {
        account: student.account,
      });
      await token.write.setVoucherActive([card, true]);

      await token.write.claimVoucher([card, await signClaim(token, cardKey, { round: 2n })], {
        account: student.account,
      });

      assert.equal(await token.read.balanceOf([student.account.address]), 2n);
      assert.equal((await token.read.getVoucher([card])).round, 2n);
    });
  });
});
