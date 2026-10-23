import { OrderStatus } from "./orderCache";
import { isExpiredAt } from "./time";

type OrderForRelease = {
  id: bigint;
  status: number;
  rewardId: number;
  expired: boolean;
  expiresAt: bigint;
};

/** Contract cap on ids per `createOrder` / `expireOrders` call. */
export const MAX_IDS_PER_CALL = 50;

/** A Waiting order whose reservation can be released: flagged by the contract or past the block time (D9). */
export function isReleasable(order: OrderForRelease, blockTimestamp: bigint | undefined): boolean {
  return (
    order.status === OrderStatus.Waiting &&
    (order.expired ||
      (blockTimestamp !== undefined && isExpiredAt(order.expiresAt, blockTimestamp)))
  );
}

/**
 * `expiredIds` argument of `createOrder` (D10): none while the stored `available` is above
 * zero, otherwise exactly one id, the oldest releasable order of that reward. Returns
 * undefined when stock is zero and nothing can be released (the reward is really sold out).
 * No retry logic: `createOrder` skips ids that someone else already expired.
 */
export function expiredIdsFor(
  reward: { id: bigint; available: number },
  orders: readonly OrderForRelease[],
  blockTimestamp: bigint | undefined,
): bigint[] | undefined {
  if (reward.available > 0) return [];
  let oldest: bigint | undefined;
  for (const order of orders) {
    if (BigInt(order.rewardId) !== reward.id || !isReleasable(order, blockTimestamp)) continue;
    if (oldest === undefined || order.id < oldest) oldest = order.id;
  }
  return oldest === undefined ? undefined : [oldest];
}

/** Ids for one `expireOrders` call: the oldest releasable orders, at most `MAX_IDS_PER_CALL`. */
export function releasableChunk(
  orders: readonly OrderForRelease[],
  blockTimestamp: bigint | undefined,
): { ids: bigint[]; total: number } {
  const all = orders
    .filter((order) => isReleasable(order, blockTimestamp))
    .map((order) => order.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { ids: all.slice(0, MAX_IDS_PER_CALL), total: all.length };
}
