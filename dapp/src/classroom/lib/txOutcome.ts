export type TxOutcome = "pending" | "success" | "reverted";

/**
 * Pure: what a receipt means. A mined-but-reverted transaction has a receipt too, so
 * "has a receipt" must never be read as "worked".
 */
export function txOutcome(
  receipt: { status: "success" | "reverted" } | undefined,
): TxOutcome {
  if (!receipt) return "pending";
  return receipt.status === "success" ? "success" : "reverted";
}
