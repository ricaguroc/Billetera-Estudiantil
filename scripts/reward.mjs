/**
 * Dev helper: reward a student with CCL, signing as the teacher.
 *
 * Exists so the chain can be seeded with real state while the teacher panel in the
 * dApp does not exist yet. It is NOT part of the product.
 *
 *   node scripts/reward.mjs <studentAddress> [amount] [--fund]
 *
 * --fund also sends the student 1 (fake) ETH, which an address needs before it can
 * pay gas for its own transactions, such as redeeming a reward.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  parseEther,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Hardhat's first development account. This key is published in every Hardhat install
// and is safe ONLY because this chain is local and worthless.
const TEACHER_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const [student, rawAmount = "25", ...flags] = process.argv.slice(2);
if (!student) {
  throw new Error("Usage: node scripts/reward.mjs <studentAddress> [amount] [--fund]");
}
const amount = BigInt(rawAmount);
const shouldFund = flags.includes("--fund");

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

const teacher = privateKeyToAccount(TEACHER_KEY);
const transport = http("http://127.0.0.1:8545");
const publicClient = createPublicClient({ chain: hardhat, transport });
const walletClient = createWalletClient({ account: teacher, chain: hardhat, transport });

if (shouldFund) {
  const hash = await walletClient.sendTransaction({
    to: student,
    value: parseEther("1"),
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`Funded ${student} with 1 ETH (gas money). tx ${hash}`);
}

const hash = await walletClient.writeContract({
  address,
  abi,
  functionName: "rewardParticipation",
  args: [student, amount],
});
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log(`Rewarded ${amount} CCL. tx ${hash} (gas used: ${receipt.gasUsed})`);

const [balance, totalSupply, ethBalance] = await Promise.all([
  publicClient.readContract({ address, abi, functionName: "balanceOf", args: [student] }),
  publicClient.readContract({ address, abi, functionName: "totalSupply" }),
  publicClient.getBalance({ address: student }),
]);

console.log(`\n${student}`);
console.log(`  CCL balance : ${balance}`);
console.log(`  ETH balance : ${formatEther(ethBalance)}`);
console.log(`  CCL totalSupply on chain: ${totalSupply}`);
