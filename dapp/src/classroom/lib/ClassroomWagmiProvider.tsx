"use client";

import type { ReactNode } from "react";
import { WagmiProvider } from "wagmi";

import { classroomChainConfig } from "./chain";
import { classroomWagmiConfig } from "./wagmi";

/** The classroom chain id, as wagmi hooks expect it. */
export function registeredChainId() {
  return classroomChainConfig.id;
}

export function ClassroomWagmiProvider({ children }: { children: ReactNode }) {
  return <WagmiProvider config={classroomWagmiConfig}>{children}</WagmiProvider>;
}
