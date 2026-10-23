/** Contract bound for a roster label, in BYTES (not characters). */
export const MAX_LABEL_BYTES = 32;
/** Contract bound for a reward name, in bytes. */
export const MAX_REWARD_NAME_BYTES = 64;

const encoder = new TextEncoder();

export function byteLength(value: string): number {
  return encoder.encode(value).length;
}

/**
 * Labels are normalized ONLY here, never by the contract: trimmed and lowercased before
 * every write, so "Ana " and "ana" can never become two different students by accident.
 */
export function normalizeLabel(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidLabel(label: string): boolean {
  const bytes = byteLength(label);
  return bytes >= 1 && bytes <= MAX_LABEL_BYTES;
}
