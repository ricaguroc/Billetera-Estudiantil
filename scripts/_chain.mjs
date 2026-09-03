/**
 * Shared plumbing for the dev helper scripts.
 *
 * Every helper needs the same four things — the ABI, the deployed address, a read client
 * and a teacher-signed write client — and each one used to assemble them itself. Three
 * copies of the same twenty lines is three places to forget to update when a path moves.
 *
 * This is scaffolding for development, not product code. Nothing in `dapp/` imports it.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const IGNITION_FUTURE_ID = "CriptoClaseTokenModule#CriptoClaseToken";

/**
 * Hardhat's first development account. This key is published in every Hardhat install
 * and is safe ONLY because this chain is local and worthless.
 *
 * It is the teacher only when the contract was deployed with this address as owner. A
 * deployment made for a passphrase-derived teacher will reject these scripts, which is
 * the correct outcome — they are a shortcut for development, not a back door.
 */
const DEV_TEACHER_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

async function readJson(path, hint) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    throw new Error(`Could not read ${path}. ${hint}`, { cause });
  }
}

export async function connect() {
  const { abi } = await readJson(
    join(ROOT, "artifacts/contracts/CriptoClaseToken.sol/CriptoClaseToken.json"),
    "Run `npm run build` to compile first.",
  );
  const addresses = await readJson(
    join(ROOT, "ignition/deployments/chain-31337/deployed_addresses.json"),
    "Run `npm run deploy:local` to deploy first.",
  );

  const address = addresses[IGNITION_FUTURE_ID];
  if (!address) {
    throw new Error(
      `No address for "${IGNITION_FUTURE_ID}". Known keys: ${Object.keys(addresses).join(", ") || "(none)"}`,
    );
  }

  const transport = http("http://127.0.0.1:8545");
  const token = { address, abi };

  const publicClient = createPublicClient({ chain: hardhat, transport });
  const walletClient = createWalletClient({
    account: privateKeyToAccount(DEV_TEACHER_KEY),
    chain: hardhat,
    transport,
  });

  // Checked up front, because the alternative is an `OwnableUnauthorizedAccount` revert
  // naming two hex addresses and leaving the reader to work out that the deployment simply
  // belongs to somebody else. Every one of these scripts is `onlyOwner` from its first
  // write, so there is no point letting them get that far.
  const owner = await publicClient.readContract({ ...token, functionName: "owner" });

  if (owner.toLowerCase() !== walletClient.account.address.toLowerCase()) {
    throw new Error(
      `This contract belongs to a different teacher, so these dev scripts cannot sign for it.\n` +
        `  contract owner : ${owner}\n` +
        `  these scripts  : ${walletClient.account.address}  (Hardhat account #0)\n\n` +
        `The deployment took its teacher from ignition/parameters.local.json, which holds an\n` +
        `address derived from a passphrase. Only the browser holds that key, so use the\n` +
        `teacher screen in the dApp instead — or redeploy for the dev account:\n` +
        `  rm -rf ignition/deployments/chain-31337\n` +
        `  (set "teacher" to ${walletClient.account.address} in ignition/parameters.local.json)\n` +
        `  npm run deploy:local`,
    );
  }

  return { token, publicClient, walletClient };
}

/**
 * Resolves a classId from the command line, failing with the list of real classes rather
 * than a bare `ClassNotFound` revert. Getting this wrong is the most likely mistake when
 * driving a multi-class contract from a shell.
 */
export async function requireClass(publicClient, token, raw) {
  const classes = await publicClient.readContract({
    ...token,
    functionName: "getClasses",
  });

  if (classes.length === 0) {
    throw new Error(
      "This contract has no classes yet. Create one:\n  node scripts/create-class.mjs \"3ro B\" 500",
    );
  }

  const classId = Number(raw);
  if (!Number.isInteger(classId) || classId < 0 || classId >= classes.length) {
    const known = classes
      .map((class_, id) => `  ${id}  ${class_.name} (${class_.minted}/${class_.cap})`)
      .join("\n");
    throw new Error(`No class with id "${raw}". Classes on this contract:\n${known}`);
  }

  return { classId, class: classes[classId] };
}
