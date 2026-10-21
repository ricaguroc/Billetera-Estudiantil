import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_BATCH_SIZE,
  MAX_BODY_BYTES,
  MAX_FEE_HISTORY_BLOCKS,
  MAX_LOG_SPAN,
  RPC_ALLOWED_METHODS,
  parseRpcBody,
  validateRpcPayload,
} from "../dapp/src/lib/rpcAllowlist";

/**
 * The proxy is the only thing standing between the browser and Hardhat's dev methods,
 * which can rewrite any contract's storage. These tests pin the boundary: what passes,
 * what is refused, and that a batch can never smuggle a forbidden call past the check.
 */
const call = (method: string, id: number | string | null = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  params: [],
});

describe("validateRpcPayload", () => {
  it("accepts a single allowed call", () => {
    const result = validateRpcPayload(call("eth_chainId"));
    assert.equal(result.ok, true);
  });

  it("accepts every method on the allowlist", () => {
    for (const method of RPC_ALLOWED_METHODS) {
      // Methods with bounded params need a well-formed one to pass.
      const params =
        method === "eth_getLogs"
          ? [{ fromBlock: "0x0", toBlock: "0x1" }]
          : method === "eth_feeHistory"
            ? ["0x4", "latest", []]
            : [];
      assert.equal(validateRpcPayload({ ...call(method), params }).ok, true, method);
    }
  });

  it("rejects Hardhat and node-admin namespaces", () => {
    for (const method of [
      "hardhat_setStorageAt",
      "hardhat_setBalance",
      "evm_mine",
      "evm_increaseTime",
      "debug_traceTransaction",
      "personal_unlockAccount",
      "admin_addPeer",
      "miner_start",
      "txpool_content",
    ]) {
      const result = validateRpcPayload(call(method, 7));
      assert.equal(result.ok, false, method);
      if (!result.ok) {
        assert.equal(result.error.code, -32601);
        assert.equal(result.id, 7);
      }
    }
  });

  it("rejects calls that would sign with a node-held account", () => {
    for (const method of ["eth_sendTransaction", "eth_sign", "eth_signTransaction", "eth_signTypedData_v4", "eth_accounts"]) {
      assert.equal(validateRpcPayload(call(method)).ok, false, method);
    }
  });

  it("is case-sensitive and does not match by prefix", () => {
    assert.equal(validateRpcPayload(call("ETH_CHAINID")).ok, false);
    assert.equal(validateRpcPayload(call("eth_chainId ")).ok, false);
    assert.equal(validateRpcPayload(call("eth_chainIdx")).ok, false);
  });

  it("rejects the whole batch when one element is forbidden", () => {
    const result = validateRpcPayload([
      call("eth_chainId", 1),
      call("hardhat_setBalance", 2),
      call("eth_blockNumber", 3),
    ]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.id, 2);
  });

  it("accepts a fully allowed batch", () => {
    const result = validateRpcPayload([call("eth_chainId", 1), call("eth_blockNumber", 2)]);
    assert.equal(result.ok, true);
  });

  it("rejects an empty batch", () => {
    const result = validateRpcPayload([]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, -32600);
  });

  it("rejects a batch above the element cap", () => {
    const batch = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => call("eth_chainId", i));
    assert.equal(validateRpcPayload(batch).ok, false);
  });

  it("rejects non-object input", () => {
    for (const input of [null, undefined, 42, "eth_chainId", true]) {
      const result = validateRpcPayload(input);
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, -32600);
    }
  });

  it("rejects malformed requests", () => {
    for (const input of [
      {},
      { jsonrpc: "2.0", id: 1 },
      { jsonrpc: "2.0", id: 1, method: 5 },
      { jsonrpc: "1.0", id: 1, method: "eth_chainId" },
      { jsonrpc: "2.0", id: {}, method: "eth_chainId" },
      { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: "x" },
      [null],
      [[call("eth_chainId")]],
    ]) {
      const result = validateRpcPayload(input);
      assert.equal(result.ok, false, JSON.stringify(input));
      if (!result.ok) assert.equal(result.error.code, -32600);
    }
  });
});

const logs = (filter: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "eth_getLogs",
  params: [filter],
});
const hex = (n: number) => "0x" + n.toString(16);

describe("resource caps", () => {
  it("caps batches at 20", () => {
    assert.equal(MAX_BATCH_SIZE, 20);
  });

  it("rejects notifications (no id)", () => {
    const { id: _id, ...noId } = call("eth_chainId");
    const result = validateRpcPayload(noId);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, -32600);
  });

  it("no longer allows web3_clientVersion", () => {
    assert.equal(validateRpcPayload(call("web3_clientVersion")).ok, false);
  });

  it("accepts eth_getLogs within the span cap", () => {
    assert.equal(validateRpcPayload(logs({ fromBlock: "0x0", toBlock: hex(MAX_LOG_SPAN - 1) })).ok, true);
    assert.equal(validateRpcPayload(logs({ fromBlock: hex(500), toBlock: hex(500) })).ok, true);
  });

  it("accepts eth_getLogs by blockHash", () => {
    assert.equal(validateRpcPayload(logs({ blockHash: "0x" + "ab".repeat(32) })).ok, true);
  });

  it("rejects eth_getLogs wider than the span cap", () => {
    const result = validateRpcPayload(logs({ fromBlock: "0x0", toBlock: hex(MAX_LOG_SPAN) }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, -32602);
  });

  it("rejects eth_getLogs with symbolic or missing bounds", () => {
    for (const filter of [
      { fromBlock: "earliest", toBlock: "latest" },
      { fromBlock: "0x0", toBlock: "latest" },
      { fromBlock: "0x0" },
      {},
      { fromBlock: "0x5", toBlock: "0x1" },
      { fromBlock: "zz", toBlock: "0x1" },
    ]) {
      assert.equal(validateRpcPayload(logs(filter)).ok, false, JSON.stringify(filter));
    }
    assert.equal(validateRpcPayload({ jsonrpc: "2.0", id: 1, method: "eth_getLogs" }).ok, false);
    assert.equal(validateRpcPayload({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [] }).ok, false);
  });

  it("caps eth_feeHistory blockCount", () => {
    const fee = (count: unknown) => ({
      jsonrpc: "2.0", id: 1, method: "eth_feeHistory", params: [count, "latest", []],
    });
    assert.equal(validateRpcPayload(fee(hex(MAX_FEE_HISTORY_BLOCKS))).ok, true);
    assert.equal(validateRpcPayload(fee(hex(MAX_FEE_HISTORY_BLOCKS + 1))).ok, false);
    assert.equal(validateRpcPayload(fee(5000)).ok, false);
    assert.equal(validateRpcPayload(fee("nope")).ok, false);
    assert.equal(validateRpcPayload({ jsonrpc: "2.0", id: 1, method: "eth_feeHistory" }).ok, false);
  });
});

describe("parseRpcBody", () => {
  it("parses valid JSON", () => {
    const result = parseRpcBody(JSON.stringify(call("eth_chainId")));
    assert.equal(result.ok, true);
  });

  it("returns a parse error for malformed JSON", () => {
    const result = parseRpcBody("{not json");
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, -32700);
  });

  it("returns a parse error for an empty body", () => {
    assert.equal(parseRpcBody("").ok, false);
  });

  it("rejects an oversized body before parsing it", () => {
    const result = parseRpcBody(" ".repeat(MAX_BODY_BYTES + 1));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, -32600);
  });
});
