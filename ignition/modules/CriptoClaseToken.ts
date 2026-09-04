import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deployment module for CriptoClaseToken.
 *
 * `admin` is the account that administers the deployment: it enables the invite codes
 * teachers use to open their own classes, and nothing more. It is not a teacher and never
 * mints. Passing it in at deploy time is what lets the contract be born owned, closing the
 * window in which an unclaimed admin role could be taken by whoever found it first.
 *
 * `maxSupply` is the total number of participations that may ever exist across every class.
 * The cap is immutable once deployed — a domain decision taken here and never again — and
 * now that anyone with a code can open a class, it is the real ceiling on the whole system.
 *
 * `classCodeHash` is `keccak256(bytes(code))` for the invite code teachers will type. The
 * module enables it right after deploy so the contract is usable the moment it lands: a
 * teacher can open a class without a second manual step. Only the hash is on chain; the
 * code word itself is the shared secret handed out off chain.
 *
 * All three come from a parameters file:
 *   hardhat ignition deploy … --parameters ignition/parameters.local.json
 */
export default buildModule("CriptoClaseTokenModule", (m) => {
  const admin = m.getParameter("admin");
  const maxSupply = m.getParameter("maxSupply", 10_000n);
  const classCodeHash = m.getParameter("classCodeHash");

  const token = m.contract("CriptoClaseToken", [admin, maxSupply]);

  // Enable the launch invite code as part of the deployment, signed by the admin (the
  // deploying account). Teachers can open classes with it immediately.
  m.call(token, "setClassCode", [classCodeHash, true]);

  return { token };
});
