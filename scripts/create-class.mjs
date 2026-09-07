/**
 * Dev helper: opens a class, signing as the Hardhat dev account.
 *
 * A freshly deployed contract holds no classes, and every other operation needs one, so
 * this is the first thing to run against a new local chain. It is NOT part of the product
 * — the teacher screen in the dApp does the same thing.
 *
 *   node scripts/create-class.mjs "3ro B - Matematica" 500
 *
 * The second argument is the class's initial supply: the CCL minted into the teacher's
 * own balance when the class opens. That allocation is the money the class runs on -- the
 * teacher pays it out for participations and gets it back when students redeem.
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

const [name, rawSupply = "500"] = process.argv.slice(2);

if (!name) {
  console.error(
    'Usage: node scripts/create-class.mjs "<class name>" [initialSupply]',
  );
  process.exitCode = 1;
  throw new Error("missing class name");
}

/**
 * The canonical URL form of a class name. Must stay byte-identical to `slugify` in
 * dapp/src/lib/identity.ts: the contract enforces name uniqueness on this hash, so a
 * script that slugged differently would open classes the dApp could never resolve.
 */
function slugify(input) {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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
    BigInt(rawSupply),
    CODE,
    keccak256(toBytes(slugify(name))),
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

console.log(
  `Created "${name}" (link #${slugify(name)}) with ${rawSupply} CCL minted to the teacher.\n`,
);
console.log("Classes on this contract:");
for (const [id, class_] of classes.entries()) {
  console.log(
    `  ${id}  ${class_.name} — ${class_.issued} CCL issued, ${class_.open ? "open" : "closed"}`,
  );
}
console.log(
  `\nStudents join at:  http://localhost:3000/#${classes.length - 1}`,
);
