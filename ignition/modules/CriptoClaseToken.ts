import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deployment module for CriptoClaseToken.
 *
 * `teacher` is a required parameter, not the deploying account. The teacher derives their
 * address in the browser from a passphrase only they hold, and whoever runs the deployment
 * never needs their key — only the address it produces. Passing it in at deploy time is
 * what lets the contract be born with an owner, closing the window in which an unclaimed
 * role could be taken by anyone who found the contract first.
 *
 * `maxSupply` is the total number of participations that may ever exist. The cap is
 * immutable once deployed, so this is a domain decision taken at deploy time and never
 * again.
 *
 * Both come from a parameters file:
 *   hardhat ignition deploy … --parameters ignition/parameters.local.json
 */
export default buildModule("CriptoClaseTokenModule", (m) => {
  const teacher = m.getParameter("teacher");
  const maxSupply = m.getParameter("maxSupply", 10_000n);

  const token = m.contract("CriptoClaseToken", [teacher, maxSupply]);

  return { token };
});
