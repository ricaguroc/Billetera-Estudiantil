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
