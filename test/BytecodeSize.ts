import assert from "node:assert/strict";
import { describe, it } from "node:test";

import hre, { network } from "hardhat";

// Size GATE (slice 2b, contracts feature-complete): both runtimes must stay under 21504 bytes,
// a margin below the EIP-170 limit of 24576, and the factory initcode under the EIP-3860 limit.
const RUNTIME_GATE = 21_504;
const INITCODE_GATE = 49_152;

const byteLength = (hex: string) => (hex.length - 2) / 2;

describe("BytecodeSize (gate)", async function () {
  const { viem } = await network.create();
  const [admin] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  async function runtimeSize(address: `0x${string}`) {
    const code = await publicClient.getCode({ address });
    assert.ok(code, "no runtime code");
    return byteLength(code);
  }

  it("keeps ClassToken and ClassFactory under the size gate", async function () {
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

    assert.ok(tokenRuntime < RUNTIME_GATE, `ClassToken runtime ${tokenRuntime}`);
    assert.ok(factoryRuntime < RUNTIME_GATE, `ClassFactory runtime ${factoryRuntime}`);
    assert.ok(factoryInitcode < INITCODE_GATE, `ClassFactory initcode ${factoryInitcode}`);
  });
});
