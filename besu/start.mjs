/**
 * Starts the local Besu node (single-validator QBFT, zero gas) on Windows, macOS or Linux.
 *
 * Expects the portable toolchain under .tools/ (see README, "Nodo local con Besu"):
 *   .tools/jdk/        Temurin JDK 25 (Besu 26.x requires Java 25; preferred over any system Java)
 *   .tools/besu/       the extracted Besu distribution (bin/besu[.bat])
 * Node data lives in besu/data/ (gitignored); delete it to reset the chain.
 * Pass --reset to wipe the data dir before starting.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const toolsDir = join(ROOT, ".tools");

function findDir(parent, test) {
  if (!existsSync(parent)) return null;
  const hit = readdirSync(parent, { withFileTypes: true }).find((e) => e.isDirectory() && test(join(parent, e.name)));
  return hit ? join(parent, hit.name) : null;
}

// Prefer the project-local JDK so the node does not depend on whatever the machine has.
const javaName = win ? "java.exe" : "java";
const localJdk = findDir(join(toolsDir, "jdk"), (d) => existsSync(join(d, "bin", javaName)));
const env = { ...process.env };
if (localJdk) {
  env.JAVA_HOME = localJdk;
  env.PATH = `${join(localJdk, "bin")}${win ? ";" : ":"}${env.PATH}`;
}

const besuHome = findDir(join(toolsDir, "besu"), (d) => existsSync(join(d, "bin", win ? "besu.bat" : "besu")));
if (!besuHome) {
  console.error("Besu not found under .tools/besu/. See the README section 'Nodo local con Besu'.");
  process.exit(1);
}

const dataDir = join(ROOT, "besu", "data");

const CORS_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn", // MetaMask (Chrome Web Store)
  "chrome-extension://ejbalbakoplchlghecdalmeeeajnimhm", // MetaMask (Edge Add-ons)
];
if (process.argv.includes("--reset")) {
  rmSync(dataDir, { recursive: true, force: true });
  console.log("Data dir wiped: the chain restarts from block 0.");
}

const args = [
  `--data-path=${dataDir}`,
  `--genesis-file=${join(ROOT, "besu", "genesis.json")}`,
  `--node-private-key-file=${join(ROOT, "besu", ".keys", "validator.key")}`,
  "--min-gas-price=0",
  "--sync-mode=FULL",
  "--data-storage-format=BONSAI",
  // p2p stays on: a BFT node only starts its consensus once the p2p layer is up, even alone.
  // Bound to loopback with discovery off so nothing is exposed and no peers are looked for.
  "--p2p-host=127.0.0.1",
  "--p2p-port=30303",
  "--discovery-enabled=false",
  "--rpc-http-enabled",
  "--rpc-http-host=127.0.0.1",
  "--rpc-http-port=8545",
  "--rpc-http-api=ETH,NET,WEB3,QBFT,TXPOOL",
  "--host-allowlist=localhost,127.0.0.1",
  // MetaMask calls the RPC from its extension origin, not from the dApp page.
  `--rpc-http-cors-origins=${CORS_ORIGINS.join(",")}`,
];

const bin = join(besuHome, "bin", win ? "besu.bat" : "besu");
// A .bat cannot be spawned directly on Windows; run it through cmd.exe with an args array
// (no shell:true, which concatenates unescaped args and triggers DEP0190).
const child = win
  ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/c", bin, ...args], { env, stdio: "inherit" })
  : spawn(bin, args, { env, stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
