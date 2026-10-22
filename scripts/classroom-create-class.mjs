/**
 * Dev helper: opens a class through the ClassFactory as the dev teacher, using the launch
 * invite code, and prints the class address.
 *
 *   node scripts/classroom-create-class.mjs "<class name>" [SYMBOL] [maxSupply]
 *   CLASSROOM_CHAIN=besu node scripts/classroom-create-class.mjs "3ro B"
 */
import { connect } from "./classroom-chain.mjs";

const CODE = "colegio-2026";
const [name, symbol = "CCL", rawSupply = "1000"] = process.argv.slice(2);

if (!name) {
  console.error('Usage: node scripts/classroom-create-class.mjs "<class name>" [SYMBOL] [maxSupply]');
  process.exit(1);
}

const { factory, publicClient, walletClient } = await connect();

const hash = await walletClient.writeContract({
  ...factory,
  functionName: "createClass",
  args: [CODE, name, symbol, BigInt(rawSupply)],
});
await publicClient.waitForTransactionReceipt({ hash });

const classes = await publicClient.readContract({
  ...factory,
  functionName: "classesOf",
  args: [walletClient.account.address],
});
const created = classes.at(-1);
console.log(`Created "${created.name}" (${created.symbol}) at ${created.cls}`);
console.log(`Teacher ${walletClient.account.address} now owns ${classes.length} class(es).`);
