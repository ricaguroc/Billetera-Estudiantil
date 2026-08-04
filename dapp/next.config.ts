import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dApp lives inside the Hardhat project, so Next finds two lockfiles and cannot
  // infer its own root. Pinning it to this directory keeps the contract workspace out
  // of the bundler's file tracing.
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;
