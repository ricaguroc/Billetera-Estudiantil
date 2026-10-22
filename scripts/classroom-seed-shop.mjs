/**
 * Dev helper: seeds a class with a few rewards so the console has something to show.
 *
 *   node scripts/classroom-seed-shop.mjs <classAddress>
 *
 * Signs as the dev teacher, who must own the class.
 */
import { connect } from "./classroom-chain.mjs";

const REWARDS = [
  { name: "Sticker", price: 5n, stock: 20 },
  { name: "Pencil", price: 10n, stock: 10 },
  { name: "Homework pass", price: 50n, stock: 3 },
];

const [classAddress] = process.argv.slice(2);
if (!classAddress) {
  console.error("Usage: node scripts/classroom-seed-shop.mjs <classAddress>");
  process.exit(1);
}

const { tokenAbi, publicClient, walletClient } = await connect();
const token = { address: classAddress, abi: tokenAbi };

for (const reward of REWARDS) {
  const hash = await walletClient.writeContract({
    ...token,
    functionName: "createReward",
    args: [reward.name, reward.price, reward.stock],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`Created reward "${reward.name}" (${reward.price} CCL, stock ${reward.stock})`);
}
