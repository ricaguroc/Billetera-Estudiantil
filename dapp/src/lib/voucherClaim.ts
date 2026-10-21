/**
 * Voucher cards: the claim-screen decisions.
 *
 * Framework-free (no React, relative imports only) so the root test suite can cover it. The
 * contract rejects every case below too, but with a raw revert the student cannot read, and
 * a few of them (a teacher session, another class) would only show up after a signature.
 */

/** Why a claim cannot go ahead, in the order the screen reports them. */
export type ClaimBlocker = "unknown" | "inactive" | "teacher" | "other-class" | "no-balance";

export interface ClaimContext {
  /** The card as read from `getVoucher`. */
  voucher: { exists: boolean; active: boolean; classId: bigint };
  /** The signed-in session, or `null` before sign-in (which always comes first). */
  session: { role: "student" | "teacher"; classId: number | null } | null;
  /** The class teacher's balance, or `undefined` while it has not loaded. */
  teacherBalance: bigint | undefined;
}

/** Returns the first reason the claim cannot succeed, or `null` if nothing blocks it. */
export function claimBlocker({ voucher, session, teacherBalance }: ClaimContext): ClaimBlocker | null {
  if (!voucher.exists) return "unknown";
  if (!voucher.active) return "inactive";

  if (session) {
    // A teacher is never enrolled in a class, so the contract would refuse them anyway.
    if (session.role === "teacher") return "teacher";
    if (session.classId === null || BigInt(session.classId) !== voucher.classId) {
      return "other-class";
    }
  }

  if (teacherBalance !== undefined && teacherBalance < 1n) return "no-balance";
  return null;
}
