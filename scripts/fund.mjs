/**
 * Funds addresses with native coin through a PLAIN transfer (viem sendTransaction).
 *
 * Why not `hardhat_setBalance`: the Besu node has no such method, and the point of this
 * script is to work identically on Hardhat and on Besu. It is only needed if an account
 * with a zero native balance cannot send transactions on the target chain.
 *
 *   node scripts/fund.mjs <address...> [--amount 1]
 *   CLASSROOM_CHAIN=besu node scripts/fund.mjs 0xabc... --amount 0.5
 *
 * Funder: FUNDER_KEY if set, otherwise the chain's admin key (Besu deployer from
 * besu/.keys/.env, or Hardhat account 0). RPC_URL overrides the endpoint.
 */
import { getAddress, formatEther, parseEther } from "viem";

import { adminKey, chain, clients } from "./classroom-chain.mjs";

const args = process.argv.slice(2);
const amountAt = args.indexOf("--amount");
const amount = amountAt === -1 ? "1" : args[amountAt + 1];
const targets = args.filter((_, i) => amountAt === -1 || (i !== amountAt && i !== amountAt + 1));

if (targets.length === 0) {
  console.error("Usage: node scripts/fund.mjs <address...> [--amount 1]");
  process.exit(1);
}

const { publicClient, walletClient } = clients(process.env.FUNDER_KEY ?? adminKey());
const value = parseEther(amount);
if (value <= 0n) throw new Error("--amount must be greater than 0.");

console.log(`Funding from ${walletClient.account.address} on chain ${chain.id}`);
for (const raw of targets) {
  const to = getAddress(raw);
  const before = await publicClient.getBalance({ address: to });
  const hash = await walletClient.sendTransaction({ to, value });
  await publicClient.waitForTransactionReceipt({ hash });
  const after = await publicClient.getBalance({ address: to });
  console.log(`  ${to}: ${formatEther(before)} -> ${formatEther(after)} ETH`);
}
