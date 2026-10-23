/** Parses a whole, non-negative decimal string (digits only). Anything else is undefined. */
export function parseWholeNumber(input: string): bigint | undefined {
  const trimmed = input.trim();
  return /^\d+$/.test(trimmed) ? BigInt(trimmed) : undefined;
}

/** Same as `parseWholeNumber`, but zero is rejected too. */
export function parsePositiveNumber(input: string): bigint | undefined {
  const value = parseWholeNumber(input);
  return value !== undefined && value > 0n ? value : undefined;
}

export const MAX_UINT32 = 2n ** 32n - 1n;
export const MAX_UINT128 = 2n ** 128n - 1n;
