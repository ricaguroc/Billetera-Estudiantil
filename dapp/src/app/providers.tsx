"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";

import { SessionProvider } from "@/lib/session";
import { wagmiConfig } from "@/lib/wagmi";

/**
 * Client-side providers for the whole app.
 *
 * wagmi keeps every chain read in a TanStack Query cache, so QueryClientProvider is a
 * hard requirement rather than an optional extra. The client is created inside state so
 * a single instance survives re-renders without being shared across requests.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>{children}</SessionProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
