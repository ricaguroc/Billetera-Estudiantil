/**
 * Dev helper: opens a class, signing as the teacher.
 *
 * A freshly deployed contract holds no classes, and every other operation needs one, so
 * this is the first thing to run against a new local chain. It is NOT part of the product
 * — the teacher panel in the dApp does the same thing.
 *
 *   node scripts/create-class.mjs "3ro B - Matematica" 500
 *
 * The second argument is the class's supply cap: how many participations it may ever
 * issue. It is checked separately from, and underneath, the contract-wide cap.
 */
import { connect } from "./_chain.mjs";

const [name, rawCap = "500"] = process.argv.slice(2);

if (!name) {
  console.error('Usage: node scripts/create-class.mjs "<class name>" [cap]');
  process.exit(1);
}

const { token, publicClient, walletClient } = await connect();

const hash = await walletClient.writeContract({
  ...token,
  functionName: "createClass",
  args: [name, BigInt(rawCap)],
});
await publicClient.waitForTransactionReceipt({ hash });

const classes = await publicClient.readContract({
  ...token,
  functionName: "getClasses",
});

console.log(`Created "${name}" with a cap of ${rawCap} CCL.\n`);
console.log("Classes on this contract:");
for (const [id, class_] of classes.entries()) {
  console.log(
    `  ${id}  ${class_.name} — ${class_.minted}/${class_.cap} minted, ${class_.open ? "open" : "closed"}`,
  );
}
console.log(
  `\nStudents join at:  http://localhost:3000/#${classes.length - 1}`,
);
