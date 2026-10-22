/**
 * Shared plumbing for the classroom dev helper scripts (new module; the legacy
 * `_chain.mjs` is untouched until the removal slice).
 *
 * Target chain: `CLASSROOM_CHAIN=besu` (chain 482026, keys from besu/.keys/.env) or the
 * default local Hardhat node (chain 31337, Hardhat's published dev account 0). `RPC_URL`
 * overrides the endpoint. Scaffolding for development, not product code.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEYS_ENV = join(ROOT, "besu", ".keys", ".env");

// Published in every Hardhat install: safe ONLY because the local chain is worthless.
const HARDHAT_ACCOUNT_0 =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export const IS_BESU = process.env.CLASSROOM_CHAIN === "besu";
export const CHAIN_ID = IS_BESU ? 482026 : 31337;
export const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8545";

if (IS_BESU && existsSync(KEYS_ENV)) process.loadEnvFile(KEYS_ENV);

export const chain = defineChain({
  id: CHAIN_ID,
  name: IS_BESU ? "CCL Besu" : "Hardhat",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

/** The key a helper signs with: the Besu teacher key, or Hardhat account 0 locally. */
export function teacherKey() {
  if (!IS_BESU) return HARDHAT_ACCOUNT_0;
  const key = process.env.TEACHER_KEY;
  if (!key) throw new Error("TEACHER_KEY is missing; start the node once to generate besu/.keys/.env.");
  return key;
}

/** The key that owns the factory and holds native funds: Besu deployer, or Hardhat account 0. */
export function adminKey() {
  if (!IS_BESU) return HARDHAT_ACCOUNT_0;
  const key = process.env.BESU_DEPLOYER_KEY;
  if (!key) throw new Error("BESU_DEPLOYER_KEY is missing; start the node once to generate besu/.keys/.env.");
  return key;
}

async function readJson(path, hint) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    throw new Error(`Could not read ${path}. ${hint}`, { cause });
  }
}

export function clients(privateKey = teacherKey()) {
  const transport = http(RPC_URL);
  return {
    publicClient: createPublicClient({ chain, transport }),
    walletClient: createWalletClient({ account: privateKeyToAccount(privateKey), chain, transport }),
  };
}

export async function connect(privateKey = teacherKey()) {
  const deployHint = `Run \`npm run deploy:classroom:${IS_BESU ? "besu" : "local"}\` first.`;
  const abi = async (name) =>
    (await readJson(join(ROOT, `artifacts/contracts/${name}.sol/${name}.json`), "Run `npm run build` first.")).abi;
  const addresses = await readJson(
    join(ROOT, `ignition/deployments/chain-${CHAIN_ID}/deployed_addresses.json`),
    deployHint,
  );
  const factoryAddress = addresses["ClassFactoryModule#ClassFactory"];
  if (!factoryAddress) throw new Error(`No ClassFactory deployed on chain ${CHAIN_ID}. ${deployHint}`);

  return {
    factory: { address: factoryAddress, abi: await abi("ClassFactory") },
    tokenAbi: await abi("ClassToken"),
    ...clients(privateKey),
  };
}
