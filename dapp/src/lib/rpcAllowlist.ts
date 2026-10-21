/**
 * Allowlist and payload validation for the `/rpc` proxy.
 *
 * Framework-free on purpose (no imports) so the root test suite can exercise it directly.
 *
 * Policy: the browser may only call methods this app actually needs. Everything else —
 * Hardhat dev methods (`hardhat_*`, `evm_*`), `debug_*`, node admin namespaces, and every
 * method that signs with a node-held account — is refused. The dApp signs locally with
 * viem and only ever submits `eth_sendRawTransaction`.
 *
 * Batches: every element is validated and the WHOLE request is rejected if any element is
 * invalid. Forwarding a partial batch would make the response shape depend on the filter.
 */

/** Methods viem/wagmi issue in this app: reads, fee/nonce discovery, raw submit, receipts. */
export const RPC_ALLOWED_METHODS: readonly string[] = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_call",
  "eth_getBalance",
  "eth_getTransactionCount",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_sendRawTransaction",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_getLogs",
  "eth_getCode",
  "net_version",
];

const ALLOWED = new Set(RPC_ALLOWED_METHODS);

/** Largest body accepted, in bytes. Signed transactions here are well under 1 KiB. */
export const MAX_BODY_BYTES = 256 * 1024;
/** Largest batch accepted. */
export const MAX_BATCH_SIZE = 20;
/** Widest `eth_getLogs` range accepted, in blocks (inclusive). Clients chunk wider scans. */
export const MAX_LOG_SPAN = 10_000;
/** Largest `eth_feeHistory` blockCount accepted. */
export const MAX_FEE_HISTORY_BLOCKS = 1024;

export type RpcError = { code: number; message: string };
type RpcId = number | string | null;

export type RpcValidation =
  | { ok: true; payload: unknown }
  | { ok: false; error: RpcError; id: RpcId };

const invalid = (message: string, id: RpcId = null): RpcValidation => ({
  ok: false,
  error: { code: -32600, message },
  id,
});

function validateOne(item: unknown): RpcValidation {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    return invalid("Invalid request");
  }
  const req = item as Record<string, unknown>;
  const id =
    typeof req.id === "number" || typeof req.id === "string" || req.id === null
      ? (req.id as RpcId)
      : null;

  if (req.jsonrpc !== "2.0") return invalid("Invalid request", id);
  // Notifications (no id) are refused: the proxy always answers, and a request without an
  // id would make the node's reply ambiguous. A non-scalar id is invalid as well.
  if (req.id === undefined || (id === null && req.id !== null)) return invalid("Invalid request", id);
  if (typeof req.method !== "string") return invalid("Invalid request", id);
  if (req.params !== undefined && typeof req.params !== "object") return invalid("Invalid request", id);
  if (req.params === null) return invalid("Invalid request", id);

  if (!ALLOWED.has(req.method)) {
    return {
      ok: false,
      error: { code: -32601, message: "Method not allowed" },
      id,
    };
  }
  const paramError = validateParams(req.method, req.params);
  if (paramError) return { ok: false, error: { code: -32602, message: paramError }, id };
  return { ok: true, payload: item };
}

const HEX_QUANTITY = /^0x[0-9a-fA-F]{1,16}$/;
const BLOCK_HASH = /^0x[0-9a-fA-F]{64}$/;

/** Per-method bounds that keep one call from costing the node unbounded work. */
function validateParams(method: string, params: unknown): string | null {
  if (method === "eth_getLogs") {
    const filter = Array.isArray(params) ? params[0] : undefined;
    if (typeof filter !== "object" || filter === null) return "Invalid filter";
    const f = filter as Record<string, unknown>;
    if (f.blockHash !== undefined) {
      return typeof f.blockHash === "string" && BLOCK_HASH.test(f.blockHash)
        ? null
        : "Invalid blockHash";
    }
    if (typeof f.fromBlock !== "string" || typeof f.toBlock !== "string") {
      return "fromBlock and toBlock must be explicit hex block numbers";
    }
    if (!HEX_QUANTITY.test(f.fromBlock) || !HEX_QUANTITY.test(f.toBlock)) {
      return "fromBlock and toBlock must be explicit hex block numbers";
    }
    const span = BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n;
    if (span < 1n) return "toBlock is before fromBlock";
    if (span > BigInt(MAX_LOG_SPAN)) return `Block range too wide (max ${MAX_LOG_SPAN})`;
  }
  if (method === "eth_feeHistory") {
    const count = Array.isArray(params) ? params[0] : undefined;
    const n =
      typeof count === "number"
        ? count
        : typeof count === "string" && HEX_QUANTITY.test(count)
          ? Number(BigInt(count))
          : NaN;
    if (!Number.isInteger(n) || n < 1 || n > MAX_FEE_HISTORY_BLOCKS) {
      return `blockCount must be between 1 and ${MAX_FEE_HISTORY_BLOCKS}`;
    }
  }
  return null;
}

/** Validates a parsed JSON-RPC payload: a single request or a batch. */
export function validateRpcPayload(input: unknown): RpcValidation {
  if (Array.isArray(input)) {
    if (input.length === 0) return invalid("Empty batch");
    if (input.length > MAX_BATCH_SIZE) return invalid("Batch too large");
    for (const item of input) {
      const result = validateOne(item);
      if (!result.ok) return result;
    }
    return { ok: true, payload: input };
  }
  return validateOne(input);
}

/** Size-checks and parses a raw request body, then validates it. */
export function parseRpcBody(text: string): RpcValidation {
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return invalid("Request body too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: -32700, message: "Parse error" }, id: null };
  }
  return validateRpcPayload(parsed);
}
