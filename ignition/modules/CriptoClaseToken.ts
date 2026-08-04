import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deployment module for CriptoClaseToken.
 *
 * The account that runs the deployment becomes the teacher: it owns the contract,
 * and it is the only address allowed to reward participations, manage the reward
 * catalog and fulfill redemptions.
 *
 * `maxSupply` is the total number of participations that may ever exist. The cap is
 * immutable once deployed, so this is a domain decision taken at deploy time and never
 * again. Override it per deployment with an Ignition parameters file.
 */
export default buildModule("CriptoClaseTokenModule", (m) => {
  const teacher = m.getAccount(0);
  const maxSupply = m.getParameter("maxSupply", 10_000n);

  const token = m.contract("CriptoClaseToken", [teacher, maxSupply]);

  return { token };
});
