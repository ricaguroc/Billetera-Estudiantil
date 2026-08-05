/**
 * Passphrase generation for the teacher's key.
 *
 * The teacher does not choose these words, and that is the point. This derivation is public
 * — the front end is open source — and the owner's address is written on chain for anyone
 * to read. So an attacker can grind candidate passphrases offline, on their own hardware,
 * with nothing to rate-limit them. A human-chosen secret loses that race; a generated one
 * does not.
 *
 * Words rather than random characters because this has to be copied onto paper by hand and
 * typed back correctly months later. A mistyped character here means the contract is gone.
 *
 * NOTE: the list is English to match the rest of the codebase. Every word is short and
 * unambiguous to spell, but if the class is Spanish-speaking, translating this one array is
 * the only change required — nothing else depends on the words themselves.
 */

/**
 * Exactly 256 words, so one random byte selects one word with no modulo bias.
 * Changing the length without revisiting `generatePassphrase` would introduce that bias.
 */
export const WORDS = [
  "anchor", "angle", "apple", "arrow", "autumn", "bacon", "badge", "baker",
  "ball", "banjo", "barn", "basil", "basin", "batch", "beach", "beam",
  "bean", "bear", "beast", "bell", "belt", "bench", "berry", "bird",
  "blade", "blank", "blend", "blink", "block", "bloom", "board", "boat",
  "bolt", "bone", "book", "boot", "brain", "brake", "brass", "bread",
  "brick", "bridge", "brief", "bright", "broom", "brown", "brush", "bucket",
  "bull", "bunch", "cabin", "cable", "cactus", "cake", "camel", "camp",
  "candle", "cane", "canoe", "canvas", "cargo", "carpet", "carrot", "castle",
  "cave", "cedar", "chain", "chair", "chalk", "charm", "cheese", "cherry",
  "chess", "chest", "chief", "chill", "circle", "clay", "clean", "clear",
  "cliff", "cloak", "clock", "cloth", "cloud", "clover", "coach", "coal",
  "coast", "coat", "cobra", "cocoa", "coffee", "coin", "comet", "copper",
  "coral", "cork", "corn", "cotton", "couch", "cover", "crab", "crane",
  "crate", "cream", "creek", "crew", "crop", "crown", "cube", "curve",
  "dance", "dawn", "deer", "delta", "desk", "dice", "disk", "dock",
  "dolphin", "donkey", "door", "dove", "dragon", "dream", "dress", "drift",
  "drum", "duck", "dune", "dust", "eagle", "earth", "east", "echo",
  "edge", "elbow", "elm", "ember", "engine", "fabric", "falcon", "farm",
  "feather", "fence", "fern", "ferry", "field", "film", "finch", "fire",
  "fish", "flag", "flame", "flask", "fleet", "flint", "float", "flour",
  "flower", "flute", "foam", "forest", "fork", "fort", "frame", "frost",
  "fruit", "fuel", "garden", "gate", "gear", "ghost", "giant", "ginger",
  "glass", "globe", "glove", "goat", "gold", "goose", "grain", "grape",
  "grass", "gravel", "green", "grove", "guitar", "gulf", "hammer", "harbor",
  "harp", "hawk", "hazel", "heart", "hedge", "herb", "hill", "hive",
  "honey", "hook", "horn", "horse", "hotel", "house", "iris", "iron",
  "island", "ivory", "jacket", "jade", "jelly", "jewel", "jungle", "kayak",
  "kettle", "kite", "kitten", "knee", "knot", "koala", "ladder", "lake",
  "lamb", "lamp", "lantern", "laurel", "lava", "leaf", "ledge", "lemon",
  "lens", "letter", "lily", "lime", "linen", "lion", "lizard", "lobby",
  "lock", "lotus", "magnet", "mango", "maple", "marble", "market", "marsh",
  "mask", "meadow", "medal", "melon", "metal", "meteor", "milk", "mint",
] as const;

/**
 * Ten words at 8 bits each: 80 bits of entropy.
 *
 * Combined with the 600 000 PBKDF2 rounds in `identity.ts`, grinding this offline costs
 * roughly 2^99 hash operations. Two extra words over a shorter phrase is a small price for
 * the key that owns the entire contract.
 */
export const WORD_COUNT = 10;

/** Generates a teacher passphrase. Never derived from anything the user typed. */
export function generatePassphrase(wordCount: number = WORD_COUNT): string {
  const bytes = new Uint8Array(wordCount);
  crypto.getRandomValues(bytes);

  // One byte indexes one word directly. With 256 words every byte value is a valid index,
  // so no value has to be rejected and no word is more likely than any other.
  return Array.from(bytes, (byte) => WORDS[byte]).join(" ");
}
