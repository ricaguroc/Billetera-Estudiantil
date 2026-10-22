import type { Address } from "viem";

import { classFactoryAbi, classFactoryAddress } from "@/contracts/classFactory";
import { classTokenAbi } from "@/contracts/classToken";

/** The single ClassFactory of the deployment this build was synced against. */
export const classFactory = {
  address: classFactoryAddress,
  abi: classFactoryAbi,
} as const;

/** Every class is its own ClassToken contract; only the address changes. */
export function classToken(address: Address) {
  return { address, abi: classTokenAbi } as const;
}
