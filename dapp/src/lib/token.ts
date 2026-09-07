import { BaseError, ContractFunctionRevertedError, type Address } from "viem";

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
  /** Total CCL ever minted into this class: the opening allocation plus every top-up. A
   *  record, not a limit — nothing on chain is checked against it any more. */
  issued: bigint;
  open: boolean;
};

/**
 * Name of the on-chain custom error a write reverted with, if the message can be decoded
 * that far.
 *
 * `viem` wraps a revert in a chain of causes rather than exposing the decoded error
 * directly. `BaseError.walk` finds the `ContractFunctionRevertedError` layer, whose
 * `data.errorName` matches one of the `error` entries in this ABI — which is what lets a
 * component tell "the teacher ran out of CCL" (`ERC20InsufficientBalance`) apart from
 * "these two accounts are not classmates" (`PeerTransferNotAllowed`) instead of showing the
 * same generic message for both.
 */
export function revertErrorName(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;

  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);

  return reverted instanceof ContractFunctionRevertedError
    ? reverted.data?.errorName
    : undefined;
}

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
