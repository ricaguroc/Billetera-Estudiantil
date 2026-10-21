/**
 * Identity in an app with no server and no login.
 *
 * Nothing here checks a password against a database, because there is no database. The
 * only thing that proves identity on a chain is a signature, and the only thing that
 * produces one is a private key. So the question is never "is this password right", it is
 * "how does this person come to hold their key".
 *
 * Both roles now answer it the same way: the key is generated at random in the browser and
 * encrypted under a password the person chooses, with the ciphertext published on chain.
 * See `keystore.ts`. A teacher used to be the exception — their key was *derived* from a
 * ten-word passphrase, because the one global owner could mint without limit and a weak
 * secret would have handed an attacker the whole system. That is no longer true: teaching
 * is scoped per class, so a stolen teacher key can only touch that teacher's own classes
 * and spend from one balance shared across all of them. It can still mint up to the global
 * supply cap through `fundClass`; that cap is what bounds the damage. A password the
 * teacher can actually change is worth more than a passphrase they can only lose.
 *
 * What remains here is name handling — the small, shared rules for turning what someone
 * typed into the canonical form the roster is keyed by.
 */

/**
 * Reduces a typed name to a single canonical form.
 *
 * Accents stripped, case folded, and runs of whitespace collapsed, so "José  Pérez" and
 * "jose perez" resolve to the same seat. The digest of this is what the contract stores as
 * a keystore's index; it never sees the name itself.
 */
export function normalizeName(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether someone typed enough to identify themselves: a first name and a surname.
 *
 * Two people who normalize to the same name compete for one seat — the first to take it
 * wins and the second is turned away — so the form insists on both.
 */
export function isCompleteName(input: string): boolean {
  return normalizeName(input).split(" ").filter(Boolean).length >= 2;
}

/**
 * Turns a class name into a URL-safe slug — the form a class link carries.
 *
 * Builds on `normalizeName` (lowercase, accents stripped, spacing collapsed) and then swaps
 * every remaining run of non-alphanumerics for a single hyphen. This is the canonical name
 * form: the contract enforces uniqueness on its hash, so "3ro B" and "3ro  b" — which slug
 * to the same thing and would share a link — are correctly treated as the same name.
 */
export function slugify(name: string): string {
  return normalizeName(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
