/**
 * Time-source rule (D9): every expiry or countdown DECISION is made against the latest
 * block timestamp (see `useLatestBlock`) or the contract's own `expired` flag, never
 * against `Date.now()`. The chain judges expiry with `block.timestamp >= expiresAt`, and
 * the browser clock can drift from it. `Date.now()` may only animate a countdown between
 * block reads; it must never enable a button or choose an id.
 */

/** Mirrors the contract's single boundary: expired exactly at `expiresAt`. */
export function isExpiredAt(expiresAt: bigint, blockTimestamp: bigint): boolean {
  return blockTimestamp >= expiresAt;
}

/** Whole seconds left before `expiresAt`, never negative. */
export function secondsRemaining(
  expiresAt: bigint,
  blockTimestamp: bigint,
): bigint {
  return expiresAt > blockTimestamp ? expiresAt - blockTimestamp : 0n;
}

const SECONDS_PER_DAY = 86_400n;
/** A Paid order is "approaching" its refund deadline within this many seconds. */
export const REFUND_WARNING_SECONDS = 7n * SECONDS_PER_DAY;

/** True when a Paid order's OWN stored `refundableAt` is within a week (or already past). */
export function isApproachingRefund(
  refundableAt: bigint,
  blockTimestamp: bigint,
): boolean {
  return refundableAt > 0n && refundableAt <= blockTimestamp + REFUND_WARNING_SECONDS;
}

/** Spanish "N días" / "N horas" / "menos de una hora" for a non-negative span. */
export function describeSpan(seconds: bigint): string {
  const days = seconds / SECONDS_PER_DAY;
  if (days >= 1n) return days === 1n ? "1 día" : `${days} días`;
  const hours = seconds / 3600n;
  if (hours >= 1n) return hours === 1n ? "1 hora" : `${hours} horas`;
  return "menos de una hora";
}

/** "M:SS" under an hour, otherwise hours and minutes, for a countdown. */
export function describeCountdown(seconds: bigint): string {
  const total = Number(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours >= 1) return `${hours} h ${minutes} min`;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
}
