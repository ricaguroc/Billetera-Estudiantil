/**
 * Order data access (D8). Pure logic, no React, so it can be reasoned about on its own.
 *
 * Terminal orders (Delivered, Rejected, Refunded, Expired) never change again. So the
 * dApp keeps:
 *   - a cache of every terminal order it has seen, and
 *   - a WATERMARK: the lowest order id such that every order below it is terminal.
 * Each poll only reads the TAIL, from the watermark to `orderCount()`, in pages of
 * `ORDER_PAGE_SIZE` (50, the contract's own cap per `getOrders` call), merges it with the
 * cache and then advances the watermark over the contiguous terminal prefix. A cold start
 * (empty cache) pages from 0 once. There is never a full-history scan per poll.
 */

/** Matches the contract's cap on a `getOrders` page. */
export const ORDER_PAGE_SIZE = 50;

/** Mirror of the contract's `Status` enum. */
export const OrderStatus = {
  None: 0,
  Waiting: 1,
  Paid: 2,
  Delivered: 3,
  Rejected: 4,
  Expired: 5,
  Refunded: 6,
} as const;

export function isTerminalStatus(status: number): boolean {
  return (
    status === OrderStatus.Delivered ||
    status === OrderStatus.Rejected ||
    status === OrderStatus.Expired ||
    status === OrderStatus.Refunded
  );
}

export type OrderLike = { id: bigint; status: number };

export type OrderCache<T extends OrderLike> = {
  watermark: bigint;
  terminal: Map<bigint, T>;
};

export function emptyOrderCache<T extends OrderLike>(): OrderCache<T> {
  return { watermark: 0n, terminal: new Map() };
}

/** Highest cached terminal id: the order to re-read on each poll to detect a chain reset. */
export function probeId<T extends OrderLike>(cache: OrderCache<T>): bigint | undefined {
  let highest: bigint | undefined;
  for (const id of cache.terminal.keys()) {
    if (highest === undefined || id > highest) highest = id;
  }
  return highest;
}

/** Fields that never change once an order exists; a mismatch means a different chain. */
export type OrderIdentity = {
  id: bigint;
  createdAt: bigint;
  rewardId: number;
  label: string;
  orderAddress: string;
};

export function sameIdentity(a: OrderIdentity, b: OrderIdentity): boolean {
  return (
    a.id === b.id &&
    a.createdAt === b.createdAt &&
    a.rewardId === b.rewardId &&
    a.label === b.label &&
    a.orderAddress === b.orderAddress
  );
}

/**
 * True when the cache cannot belong to the chain anymore: the on-chain order count is below
 * the watermark, a cached id is outside the current range, or the re-read `probe` (the
 * order at `probeId(cache)`) differs from the cached copy. The probe check catches a reset
 * onto a chain that already holds as many orders as the watermark.
 */
export function isStaleCache<T extends OrderLike & OrderIdentity>(
  cache: OrderCache<T>,
  total: bigint,
  probe?: T,
): boolean {
  if (total < cache.watermark) return true;
  for (const id of cache.terminal.keys()) {
    if (id >= total) return true;
  }
  const id = probeId(cache);
  if (id === undefined) return false;
  const cached = cache.terminal.get(id);
  return !probe || !cached || !sameIdentity(cached, probe);
}

/**
 * Reads the tail, merges it with the cache and returns the full ordered list plus the
 * updated cache. `fetchPage(start, count)` must return the orders from `start`.
 */
export async function syncOrders<T extends OrderLike & OrderIdentity>(
  cache: OrderCache<T>,
  total: bigint,
  fetchPage: (start: bigint, count: number) => Promise<readonly T[]>,
  probe?: T,
): Promise<{ orders: T[]; cache: OrderCache<T> }> {
  // A chain reset or redeploy leaves the cache ahead of the chain: drop it and rescan.
  if (isStaleCache(cache, total, probe)) cache = emptyOrderCache<T>();

  const tail = new Map<bigint, T>();
  for (let start = cache.watermark; start < total; start += BigInt(ORDER_PAGE_SIZE)) {
    const page = await fetchPage(start, ORDER_PAGE_SIZE);
    if (page.length === 0) break;
    for (const order of page) tail.set(order.id, order);
  }

  const terminal = new Map(cache.terminal);
  for (const order of tail.values()) {
    if (isTerminalStatus(order.status)) terminal.set(order.id, order);
  }

  let watermark = cache.watermark;
  while (terminal.has(watermark)) watermark += 1n;

  // Fresh tail entries win over cached ones; terminal entries never differ anyway.
  const merged = new Map(terminal);
  for (const [id, order] of tail) merged.set(id, order);

  const orders = [...merged.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  return { orders, cache: { watermark, terminal } };
}
