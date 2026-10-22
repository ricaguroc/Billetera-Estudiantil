"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ClassroomWagmiProvider } from "../lib/ClassroomWagmiProvider";

/**
 * Providers for the `/classroom` route. They sit INSIDE the root layout's legacy
 * providers and shadow them: wagmi hooks resolve the nearest provider, so everything under
 * `/classroom` uses the injected-wallet config and its own query cache.
 */
export function ClassroomProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <ClassroomWagmiProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ClassroomWagmiProvider>
  );
}
