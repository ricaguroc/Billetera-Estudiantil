import type { Address } from "viem";

import {
  criptoClaseTokenAbi,
  criptoClaseTokenAddress,
} from "@/contracts/criptoClaseToken";

/** Address + ABI pair, spread into every wagmi contract hook. */
export const token = {
  address: criptoClaseTokenAddress,
  abi: criptoClaseTokenAbi,
} as const;

/** Mirror of the `Class` struct returned by `getClass` / `getClasses`. */
export type Class = {
  name: string;
  cap: bigint;
  minted: bigint;
  open: boolean;
};

/** Mirror of the `Student` struct returned by `getStudents`. */
export type Student = {
  account: Address;
  name: string;
  active: boolean;
};

/** Mirror of the `Reward` struct returned by `getReward` / `getRewards`. */
export type Reward = {
  classId: bigint;
  name: string;
  cost: bigint;
  stock: bigint;
  active: boolean;
};

/** `RedemptionStatus` in the contract. Solidity enums arrive as plain numbers. */
export const RedemptionStatus = {
  Pending: 0,
  Fulfilled: 1,
} as const;

/**
 * Mirror of the `Redemption` struct returned by `getRedemption` / `getRedemptions`.
 *
 * `status` is typed as `number` rather than the narrower `0 | 1` union: Solidity enums are
 * ABI-encoded as `uint8`, and abitype (correctly) infers that as `number`, not a literal.
 * Compare it against `RedemptionStatus.Fulfilled` rather than switching on it.
 */
export type Redemption = {
  classId: bigint;
  student: Address;
  rewardId: bigint;
  cost: bigint;
  status: number;
};
