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

const hardhatArgs = [
  `--env-file=${join(ROOT, "besu", ".keys", ".env")}`,
  join(ROOT, "node_modules", "hardhat", "dist", "src", "cli.js"),
  "ignition", "deploy", "ignition/modules/CriptoClaseToken.ts",
  "--network", "besu",
  "--parameters", "ignition/parameters.besu.json",
];

for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  const run = spawnSync(process.execPath, hardhatArgs, {
    cwd: ROOT, input: "y\n", encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
  const out = `${run.stdout}${run.stderr}`;
  if (run.status === 0) {
    process.stdout.write(out);
    const sync = spawnSync(process.execPath, [join(ROOT, "scripts", "sync-contract.mjs"), "--chain-id", CHAIN_ID], {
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
console.error("Deployment did not settle; rerun `npm run deploy:besu`.");
process.exit(1);
