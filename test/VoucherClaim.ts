import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { claimBlocker, type ClaimContext } from "@/lib/voucherClaim";

function context(overrides: Partial<ClaimContext> = {}): ClaimContext {
  return {
    voucher: { exists: true, active: true, classId: 2n },
    session: { role: "student", classId: 2 },
    teacherBalance: 10n,
    ...overrides,
  };
}

/**
 * The decisions the claim screen makes before it lets a student press the button. Each one
 * maps to a message; the contract would reject every case too, but with a raw revert the
 * student cannot read.
 */
describe("claim pre-checks", function () {
  it("lets an enrolled-class student claim an active card", function () {
    assert.equal(claimBlocker(context()), null);
  });

  it("reports an unknown card first, whatever else is true", function () {
    assert.equal(
      claimBlocker(context({ voucher: { exists: false, active: false, classId: 0n } })),
      "unknown",
    );
  });

  it("reports an inactive card", function () {
    assert.equal(
      claimBlocker(context({ voucher: { exists: true, active: false, classId: 2n } })),
      "inactive",
    );
  });

  it("reports a teacher session, even for a card of their own class", function () {
    assert.equal(
      claimBlocker(context({ session: { role: "teacher", classId: null } })),
      "teacher",
    );
  });

  it("reports a student signed in to another class", function () {
    assert.equal(
      claimBlocker(context({ session: { role: "student", classId: 5 } })),
      "other-class",
    );
  });

  it("reports an empty teacher balance only once everything else is fine", function () {
    assert.equal(claimBlocker(context({ teacherBalance: 0n })), "no-balance");
    assert.equal(
      claimBlocker(
        context({
          teacherBalance: 0n,
          voucher: { exists: true, active: false, classId: 2n },
        }),
      ),
      "inactive",
    );
  });

  it("does not block while the balance has not loaded yet", function () {
    assert.equal(claimBlocker(context({ teacherBalance: undefined })), null);
  });

  it("does not block when there is no session yet (sign-in comes first)", function () {
    assert.equal(claimBlocker(context({ session: null })), null);
  });
});
