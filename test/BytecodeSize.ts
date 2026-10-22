import assert from "node:assert/strict";
import { describe, it } from "node:test";

import hre, { network } from "hardhat";

// Smoke test for slice 1b: it reports the sizes and enforces only a loose bound.
// The real gate (runtime < 21504, factory initcode < 49152) lands in slice 2b.
// Slice 2a adds an EARLY SIGNAL: if the ClassToken runtime passes ~18 KB, the EIP-1167 clones
// fallback has to move earlier in the plan.
const EIP170_LIMIT = 24_576;
const CLASS_TOKEN_EARLY_SIGNAL = 18_432;
const EIP3860_LIMIT = 49_152;

const byteLength = (hex: string) => (hex.length - 2) / 2;

describe("BytecodeSize (smoke)", async function () {
  const { viem } = await network.create();
  const [admin] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  async function runtimeSize(address: `0x${string}`) {
    const code = await publicClient.getCode({ address });
    assert.ok(code, "no runtime code");
    return byteLength(code);
  }

  it("reports ClassToken and ClassFactory sizes under the EVM limits", async function () {
    const token = await viem.deployContract("ClassToken", [
      "Class",
      "CCL",
      1000n,
      admin.account.address,
    ]);
    const factory = await viem.deployContract("ClassFactory", [admin.account.address]);
    const factoryArtifact = await hre.artifacts.readArtifact("ClassFactory");

    const tokenRuntime = await runtimeSize(token.address);
    const factoryRuntime = await runtimeSize(factory.address);
    const factoryInitcode = byteLength(factoryArtifact.bytecode);

    console.log(`ClassToken runtime:   ${tokenRuntime} bytes`);
    console.log(`ClassFactory runtime: ${factoryRuntime} bytes`);
    console.log(`ClassFactory initcode: ${factoryInitcode} bytes`);

    assert.ok(tokenRuntime < EIP170_LIMIT, `ClassToken runtime ${tokenRuntime}`);
    assert.ok(
      tokenRuntime < CLASS_TOKEN_EARLY_SIGNAL,
      `ClassToken runtime ${tokenRuntime} passed the 18 KB early signal: move the clones fallback earlier`,
    );
    assert.ok(factoryRuntime < EIP170_LIMIT, `ClassFactory runtime ${factoryRuntime}`);
    assert.ok(factoryInitcode < EIP3860_LIMIT, `ClassFactory initcode ${factoryInitcode}`);
  });
});
