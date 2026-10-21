import { MAX_BODY_BYTES, parseRpcBody, type RpcError } from "@/lib/rpcAllowlist";

/**
 * Filtered JSON-RPC reverse proxy: the browser talks only to `/rpc`, never to the node.
 *
 * Configuration (server-only, never exposed to the browser):
 *   RPC_UPSTREAM_URL  URL of the node to forward to. Default: http://127.0.0.1:8545
 *
 * Error convention: JSON-RPC errors travel in HTTP 200 with an `error` object, as the
 * spec expects and as viem parses them. Only transport problems use a non-200 status:
 *   405 non-POST, 502 node unreachable, redirecting, non-JSON or oversized reply.
 * Oversized request bodies get the usual -32600 error (HTTP 200) and are cut off while
 * streaming, so they are never fully buffered.
 *
 * Request bodies are NEVER logged: they carry signed transactions.
 */
export const dynamic = "force-dynamic";

const UPSTREAM = process.env.RPC_UPSTREAM_URL ?? "http://127.0.0.1:8545";
const UPSTREAM_TIMEOUT_MS = 15_000;
/** Largest node reply relayed to the browser, in bytes. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

class TooLargeError extends Error {}

/** Reads a body as a stream, aborting as soon as it exceeds `limit` bytes. */
async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const declaredLength = (headers: Headers): number => Number(headers.get("content-length") ?? 0);

function rpcError(error: RpcError, id: number | string | null, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id, error }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const tooLarge = (): Response =>
    rpcError({ code: -32600, message: "Request body too large" }, null);
  if (declaredLength(request.headers) > MAX_BODY_BYTES) return tooLarge();

  let text: string;
  try {
    text = await readLimited(request.body, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof TooLargeError) return tooLarge();
    return rpcError({ code: -32700, message: "Parse error" }, null);
  }
  const validation = parseRpcBody(text);
  if (!validation.ok) return rpcError(validation.error, validation.id);

  try {
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validation.payload),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (declaredLength(upstream.headers) > MAX_RESPONSE_BYTES) throw new TooLargeError();
    // Parsed and re-serialized rather than piped, so only JSON ever reaches the browser.
    const data: unknown = JSON.parse(await readLimited(upstream.body, MAX_RESPONSE_BYTES));
    return Response.json(data);
  } catch (error) {
    // Class name only: messages and bodies may carry signed transactions.
    console.error("rpc proxy upstream failure:", error instanceof Error ? error.name : "unknown");
    return rpcError({ code: -32603, message: "Upstream node unavailable" }, null, 502);
  }
}

export function GET(): Response {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}
