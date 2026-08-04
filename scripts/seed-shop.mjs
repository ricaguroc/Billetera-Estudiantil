/**
 * Dev helper: fills the reward catalog with a few sample items, signing as the teacher.
 *
 * Only useful before the teacher has created any reward through the dApp. Like
 * scripts/reward.mjs, this is scaffolding for development, not product code.
 *
 *   node scripts/seed-shop.mjs
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const TEACHER_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const CATALOG = [
  { name: "Skip one homework", cost: 10n, stock: 3n },
  { name: "Choose the class music", cost: 5n, stock: 5n },
  { name: "Extra 15 minute break", cost: 20n, stock: 1n },
];

const { abi } = JSON.parse(
  await readFile(
    join(ROOT, "artifacts/contracts/CriptoClaseToken.sol/CriptoClaseToken.json"),
    "utf8",
  ),
);
const addresses = JSON.parse(
  await readFile(
    join(ROOT, "ignition/deployments/chain-31337/deployed_addresses.json"),
    "utf8",
  ),
);
const address = addresses["CriptoClaseTokenModule#CriptoClaseToken"];

const transport = http("http://127.0.0.1:8545");
const publicClient = createPublicClient({ chain: hardhat, transport });
const walletClient = createWalletClient({
  account: privateKeyToAccount(TEACHER_KEY),
  chain: hardhat,
  transport,
});

for (const { name, cost, stock } of CATALOG) {
  const hash = await walletClient.writeContract({
    address,
    abi,
    functionName: "createReward",
    args: [name, cost, stock],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`Created "${name}" — ${cost} CCL, stock ${stock}`);
}

const count = await publicClient.readContract({
  address,
  abi,
  functionName: "rewardCount",
});
console.log(`\nCatalog now holds ${count} rewards.`);
