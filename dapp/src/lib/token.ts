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

/** Mirror of the `Reward` struct returned by `getReward`. */
export type Reward = {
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

/** Mirror of the `Redemption` struct returned by `getRedemption`. */
export type Redemption = {
  student: Address;
  rewardId: bigint;
  cost: bigint;
  status: (typeof RedemptionStatus)[keyof typeof RedemptionStatus];
};
