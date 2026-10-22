import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { keccak256, toBytes } from "viem";

import ClassFactoryModule from "../ignition/modules/ClassFactory.js";

const CODE_HASH = keccak256(toBytes("colegio-2026"));

async function readParameters(file: string) {
  const raw = JSON.parse(await readFile(new URL(`../ignition/${file}`, import.meta.url), "utf8"));
  return raw.ClassFactoryModule as Record<string, string>;
}

describe("Classroom deployment", async function () {
  const { viem, ignition } = await network.create();
  const [deployer] = await viem.getWalletClients();

  for (const file of ["parameters.classroom.local.json", "parameters.classroom.besu.json"]) {
    it(`${file} carries the launch invite code and the factory settings`, async function () {
      const params = await readParameters(file);
      assert.equal(params.inviteCodeHash, CODE_HASH);
      assert.match(params.admin, /^0x[0-9a-fA-F]{40}$/);
      assert.ok(BigInt(params.inviteUses) > 0n, "inviteUses must enable the code");
      assert.ok(BigInt(params.maxClassesPerTeacher) > 0n);
    });
  }

  it("deploys the factory owned by the admin with the invite code enabled", async function () {
    const params = await readParameters("parameters.classroom.local.json");
    const { factory } = await ignition.deploy(ClassFactoryModule, {
      parameters: {
        ClassFactoryModule: { ...params, admin: deployer.account.address },
      },
    });

    assert.equal((await factory.read.owner()).toLowerCase(), deployer.account.address.toLowerCase());
    assert.equal(await factory.read.inviteUsesOf([CODE_HASH]), Number(params.inviteUses));
    assert.equal(await factory.read.maxClassesPerTeacher(), Number(params.maxClassesPerTeacher));
  });
});
