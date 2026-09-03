/**
 * Dev helper: fills a class's reward catalog with a few sample items, signing as the
 * teacher.
 *
 * Only useful before the teacher has created any reward through the dApp. Like
 * scripts/reward.mjs, this is scaffolding for development, not product code.
 *
 *   node scripts/seed-shop.mjs <classId>
 */
import { connect, requireClass } from "./_chain.mjs";

// Spanish, because these end up on screen in front of a class.
const CATALOG = [
  { name: "Saltear una tarea", cost: 10n, stock: 3n },
  { name: "Elegir la musica de la clase", cost: 5n, stock: 5n },
  { name: "Recreo extra de 15 minutos", cost: 20n, stock: 1n },
];

const [rawClassId] = process.argv.slice(2);

if (!rawClassId) {
  console.error("Usage: node scripts/seed-shop.mjs <classId>");
  process.exit(1);
}

const { token, publicClient, walletClient } = await connect();
const { classId, class: class_ } = await requireClass(
  publicClient,
  token,
  rawClassId,
);

for (const { name, cost, stock } of CATALOG) {
  const hash = await walletClient.writeContract({
    ...token,
    functionName: "createReward",
    args: [BigInt(classId), name, cost, stock],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`Created "${name}" — ${cost} CCL, stock ${stock}`);
}

const [ids] = await publicClient.readContract({
  ...token,
  functionName: "getRewards",
  args: [BigInt(classId)],
});

console.log(`\n"${class_.name}" now offers ${ids.length} rewards.`);
