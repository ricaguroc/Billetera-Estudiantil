/**
 * Dev helper: opens a class, signing as the Hardhat dev account.
 *
 * A freshly deployed contract holds no classes, and every other operation needs one, so
 * this is the first thing to run against a new local chain. It is NOT part of the product
 * — the teacher screen in the dApp does the same thing.
 *
 *   node scripts/create-class.mjs "3ro B - Matematica" 500
 *
 * The second argument is the class's supply cap: how many participations it may ever
 * issue. It is checked separately from, and underneath, the contract-wide cap.
 *
 * The dev account is the admin here, so it enables the invite code first (idempotent) and
 * then opens the class with it — becoming that class's teacher, the role every later dev
 * script (rewarding, the shop) signs as.
 */
import { keccak256, toBytes, toHex } from "viem";

import { connect } from "./_chain.mjs";

const CODE = "colegio-2026";
const TEACHER_NAME = "Docente Dev";
// A stand-in teacher keystore. These scripts never sign in by password — they hold the
// dev key directly — so the blob only has to be non-empty for the first registration.
const TEACHER_BLOB = toHex(toBytes("dev-teacher-blob-v1"));

const [name, rawCap = "500"] = process.argv.slice(2);

if (!name) {
  console.error('Usage: node scripts/create-class.mjs "<class name>" [cap]');
  process.exit(1);
}

const { token, publicClient, walletClient } = await connect();

// The dev account is the admin, so make sure the invite code is enabled before using it.
const enableHash = await walletClient.writeContract({
  ...token,
  functionName: "setClassCode",
  args: [keccak256(toBytes(CODE)), true],
});
await publicClient.waitForTransactionReceipt({ hash: enableHash });

const hash = await walletClient.writeContract({
  ...token,
  functionName: "createClass",
  args: [
    name,
    BigInt(rawCap),
    CODE,
    keccak256(toBytes(TEACHER_NAME)),
    TEACHER_NAME,
    TEACHER_BLOB,
  ],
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
