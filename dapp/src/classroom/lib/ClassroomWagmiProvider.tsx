"use client";

import type { ReactNode } from "react";
import { WagmiProvider, type ResolvedRegister } from "wagmi";

import { classroomChainConfig } from "./chain";
import { classroomWagmiConfig } from "./wagmi";

/*
 * SINGLE CAST SITE. wagmi's global `Register` still names the legacy Hardhat-only config,
 * so its types only accept chain id 31337 and that config's shape. The classroom config
 * is correct at runtime (the nearest provider wins); only the types disagree.
 * Everything else in /classroom goes through the two helpers below.
 */

type RegisteredConfig = ResolvedRegister["config"];
type RegisteredChainId = RegisteredConfig["chains"][number]["id"];

/** The classroom chain id, typed the way wagmi hooks expect it. */
export function registeredChainId(): RegisteredChainId {
  // TODO(slice 7): remove when the legacy wagmi Register is deleted
  return classroomChainConfig.id as unknown as RegisteredChainId;
}

export function ClassroomWagmiProvider({ children }: { children: ReactNode }) {
  // TODO(slice 7): remove when the legacy wagmi Register is deleted
  const config = classroomWagmiConfig as unknown as RegisteredConfig;
  return <WagmiProvider config={config}>{children}</WagmiProvider>;
}
