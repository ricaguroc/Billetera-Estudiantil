/**
 * Dev helper: reward a student with CCL, signing as the teacher.
 *
 * Exists so the chain can be seeded with real state without clicking through the dApp.
 * It is NOT part of the product.
 *
 *   node scripts/reward.mjs <classId> <studentAddress> [amount] [--fund]
 *
 * --fund also sends the student 1 (fake) ETH. The dApp offers zero gas price so a student
 * can transact on their very first visit with nobody having funded them, but a tool that
 * does not — curl, cast, a REPL — still needs the address to hold something.
 *
 * The student must already be enrolled in the class: `rewardParticipation` reverts with
 * `NotEnrolled` otherwise. That is deliberate, and this script cannot work around it —
 * enrolling requires the student's own key, which only their browser ever holds.
 */
import { formatEther, parseEther } from "viem";

import { connect, requireClass } from "./_chain.mjs";

const [rawClassId, student, rawAmount = "25", ...flags] = process.argv.slice(2);

if (!rawClassId || !student) {
  // Safe here: nothing has opened a socket yet.
  console.error(
    "Usage: node scripts/reward.mjs <classId> <studentAddress> [amount] [--fund]",
  );
  process.exit(1);
}

const amount = BigInt(rawAmount);
const shouldFund = flags.includes("--fund");

const { token, publicClient, walletClient } = await connect();
const { classId, class: class_ } = await requireClass(
  publicClient,
  token,
  rawClassId,
);

const isEnrolled = await publicClient.readContract({
  ...token,
  functionName: "isEnrolled",
  args: [BigInt(classId), student],
});

if (isEnrolled) {
  await grant();
} else {
  console.error(
    `${student} is not on the roster of "${class_.name}".\n` +
      "The student has to join from the dApp first — enrolling publishes a key only\n" +
      `their browser holds. Send them:  http://localhost:3000/#${classId}`,
  );
  // Deliberately not `process.exit`: viem's HTTP transport still holds an open handle,
  // and tearing the event loop down under it makes libuv abort on Windows — a script that
  // just printed a correct, helpful message would appear to crash right after it. Setting
  // the code lets Node drain its handles and exit 1 on its own.
  process.exitCode = 1;
}

async function grant() {
  if (shouldFund) {
    const funding = await walletClient.sendTransaction({
      to: student,
      value: parseEther("1"),
    });
    await publicClient.waitForTransactionReceipt({ hash: funding });
    console.log(`Funded ${student} with 1 ETH (gas money). tx ${funding}`);
  }

  const hash = await walletClient.writeContract({
    ...token,
    functionName: "rewardParticipation",
    args: [BigInt(classId), student, amount],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(
    `Rewarded ${amount} CCL. tx ${hash} (gas used: ${receipt.gasUsed})`,
  );

  const [balance, ethBalance, updated] = await Promise.all([
    publicClient.readContract({
      ...token,
      functionName: "balanceOf",
      args: [student],
    }),
    publicClient.getBalance({ address: student }),
    publicClient.readContract({
      ...token,
      functionName: "getClass",
      args: [BigInt(classId)],
    }),
  ]);

  console.log(`\n${student} in "${updated.name}"`);
  console.log(`  CCL balance : ${balance}`);
  console.log(`  ETH balance : ${formatEther(ethBalance)}`);
  // Counts every participation the class ever issued, including ones already spent on a
  // reward. Rewarding no longer mints, so `issued` does not move here; what moves is the
  // teacher's balance, which is the figure that actually limits the next reward.
  console.log(`  Class issued (total ever minted): ${updated.issued}`);
}
