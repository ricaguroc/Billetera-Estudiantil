/**
 * Deploys the Ignition module to the local Besu node and syncs the dApp's ABI/address.
 *
 * Why a wrapper instead of a bare `hardhat ignition deploy`:
 *   Besu answers eth_getTransactionByHash for a still-pending transaction WITHOUT the
 *   blockHash/blockNumber fields (the spec says null). Ignition's response check is strict
 *   and aborts with HHE10401 whenever it polls inside the ~2s block window. The failure is
 *   harmless: Ignition journals every step and resumes where it stopped, so rerunning until
 *   it succeeds is safe and idempotent. This script does exactly that (max 8 attempts).
 *
 * Modes: no flag deploys the legacy CriptoClaseToken module (`npm run deploy:besu`);
 * `--classroom` deploys the ClassFactory module with its own parameter file and syncs only
 * the classroom ABIs (`npm run deploy:classroom:besu`), leaving the legacy output untouched.
 *
 * The deployer key is read from besu/.keys/.env (BESU_DEPLOYER_KEY) via --env-file.
 * Ignition's "Confirm deploy to network?" prompt is answered with "y" because the target
 * is fixed to the local Besu network by this script.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHAIN_ID = "482026";
const MAX_ATTEMPTS = 8;

const CLASSROOM = process.argv.includes("--classroom");
const MODULE = CLASSROOM ? "ignition/modules/ClassFactory.ts" : "ignition/modules/CriptoClaseToken.ts";
const PARAMETERS = CLASSROOM ? "ignition/parameters.classroom.besu.json" : "ignition/parameters.besu.json";
const SYNC_ARGS = CLASSROOM ? ["--target", "classroom"] : [];
const RERUN = CLASSROOM ? "npm run deploy:classroom:besu" : "npm run deploy:besu";

const hardhatArgs = [
  `--env-file=${join(ROOT, "besu", ".keys", ".env")}`,
  join(ROOT, "node_modules", "hardhat", "dist", "src", "cli.js"),
  "ignition", "deploy", MODULE,
  "--network", "besu",
  "--parameters", PARAMETERS,
];

for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  const run = spawnSync(process.execPath, hardhatArgs, {
    cwd: ROOT, input: "y\n", encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
  const out = `${run.stdout}${run.stderr}`;
  if (run.status === 0) {
    process.stdout.write(out);
    const sync = spawnSync(process.execPath, [join(ROOT, "scripts", "sync-contract.mjs"), "--chain-id", CHAIN_ID, ...SYNC_ARGS], {
      cwd: ROOT, stdio: "inherit",
    });
    process.exit(sync.status ?? 1);
  }
  if (!out.includes("HHE10401")) {
    process.stdout.write(out);
    process.exit(run.status ?? 1);
  }
  console.log(`Besu pending-tx quirk (HHE10401) on attempt ${attempt}; resuming the deployment...`);
}
console.error(`Deployment did not settle; rerun \`${RERUN}\`.`);
process.exit(1);
