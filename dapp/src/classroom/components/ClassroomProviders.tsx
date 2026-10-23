"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ClassroomWagmiProvider } from "../lib/ClassroomWagmiProvider";

/**
 * Providers for the `/classroom` route: the injected-wallet wagmi config and its own
 * query cache. The root layout mounts no providers.
 */
export function ClassroomProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <ClassroomWagmiProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ClassroomWagmiProvider>
  );
}
