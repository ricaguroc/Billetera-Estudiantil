import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hexToBytes, size } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import { slugify } from "@/lib/identity";
import {
  buildClaimLink,
  decryptCardKey,
  encryptCardKey,
  generateCard,
  isVoucherFragment,
  parseVoucherFragment,
} from "@/lib/voucherKeys";

/**
 * The browser-side half of voucher cards that no contract test can see: how a card key is
 * sealed for the chain, and how it travels in a link. A blob that cannot be reopened is a
 * teacher unable to re-print their cards, discovered long after the originals are gone.
 */
describe("voucher card keys", function () {
  const TEACHER_KEY = generatePrivateKey();

  it("generates a key whose address is the one it will register", function () {
    const card = generateCard();

    assert.match(card.privateKey, /^0x[0-9a-f]{64}$/);
    assert.equal(card.address, privateKeyToAddress(card.privateKey));
  });

  it("generates a different card every time", function () {
    assert.notEqual(generateCard().privateKey, generateCard().privateKey);
  });

  describe("sealing the card key for the chain", function () {
    it("round-trips under the teacher key", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);

      assert.equal(await decryptCardKey(TEACHER_KEY, card.address, blob), card.privateKey);
    });

    it("writes 0x01 || iv(12) || ciphertext+tag(48) = 61 bytes", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);

      assert.equal(size(blob), 61);
      assert.equal(hexToBytes(blob)[0], 1);
    });

    it("never carries the plaintext key", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);

      assert.ok(!blob.includes(card.privateKey.slice(2)));
    });

    it("uses a fresh iv, so sealing twice gives different blobs", async function () {
      const card = generateCard();

      assert.notEqual(
        await encryptCardKey(TEACHER_KEY, card.privateKey),
        await encryptCardKey(TEACHER_KEY, card.privateKey),
      );
    });

    it("fails under a different teacher key", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);

      await assert.rejects(decryptCardKey(generatePrivateKey(), card.address, blob));
    });

    it("fails when the blob is read under another card address (salt and AAD bind it)", async function () {
      const card = generateCard();
      const other = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);

      await assert.rejects(decryptCardKey(TEACHER_KEY, other.address, blob));
    });

    it("fails when the blob was tampered with", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);
      const bytes = hexToBytes(blob);
      bytes[bytes.length - 1] ^= 1;
      const tampered = `0x${Buffer.from(bytes).toString("hex")}` as const;

      await assert.rejects(decryptCardKey(TEACHER_KEY, card.address, tampered));
    });

    it("rejects an unknown version byte and a wrong length", async function () {
      const card = generateCard();
      const blob = await encryptCardKey(TEACHER_KEY, card.privateKey);
      const bytes = hexToBytes(blob);
      bytes[0] = 2;
      const future = `0x${Buffer.from(bytes).toString("hex")}` as const;

      await assert.rejects(decryptCardKey(TEACHER_KEY, card.address, future));
      await assert.rejects(decryptCardKey(TEACHER_KEY, card.address, "0x0102"));
    });
  });

  describe("the card link", function () {
    it("puts the key in the fragment as v1.<64 hex>, never in path or query", function () {
      const card = generateCard();
      const link = buildClaimLink("https://clase.example", card.privateKey);

      assert.equal(link, `https://clase.example/claim#v1.${card.privateKey.slice(2)}`);

      const url = new URL(link);
      assert.equal(url.pathname, "/claim");
      assert.equal(url.search, "");
      assert.ok(!url.pathname.includes(card.privateKey.slice(2)));
    });

    it("parses back to the same key, with or without the leading #", function () {
      const card = generateCard();
      const fragment = `v1.${card.privateKey.slice(2)}`;

      assert.equal(parseVoucherFragment(fragment), card.privateKey);
      assert.equal(parseVoucherFragment(`#${fragment}`), card.privateKey);
    });

    it("rejects malformed fragments", function () {
      const hex = generatePrivateKey().slice(2);

      assert.equal(parseVoucherFragment(""), null);
      assert.equal(parseVoucherFragment("#"), null);
      assert.equal(parseVoucherFragment(`v2.${hex}`), null);
      assert.equal(parseVoucherFragment(`v1.${hex.slice(2)}`), null);
      assert.equal(parseVoucherFragment(`v1.${hex}00`), null);
      assert.equal(parseVoucherFragment(`v1.${"z".repeat(64)}`), null);
      assert.equal(parseVoucherFragment(`v1.0x${hex.slice(2)}`), null);
    });

    it("never mistakes a class slug for a voucher", function () {
      for (const name of ["V1", "v1 abc", "3ro B - Matematica", "v1.5", "v1"]) {
        assert.equal(parseVoucherFragment(slugify(name)), null);
      }
    });

    it("recognises any versioned voucher fragment so class routing can ignore it", function () {
      const hex = generatePrivateKey().slice(2);

      assert.equal(isVoucherFragment(`v1.${hex}`), true);
      assert.equal(isVoucherFragment(`#v1.${hex}`), true);
      // A future version, or a malformed one, is still not a class code.
      assert.equal(isVoucherFragment("v2.whatever"), true);
      assert.equal(isVoucherFragment("v12.x"), true);
      assert.equal(isVoucherFragment("v1."), true);
    });

    it("does not treat class links as voucher fragments", function () {
      for (const fragment of ["", "3", "3ro-b-matematica", "v1", "v1abc", "va.1", "xv1.a", "V1.a"]) {
        assert.equal(isVoucherFragment(fragment), false, fragment);
      }
      for (const name of ["V1", "v1 abc", "3ro B - Matematica", "v1.5", "v1"]) {
        assert.equal(isVoucherFragment(slugify(name)), false, name);
      }
    });
  });
});
