import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deployment module for the wallet-first classroom: one ClassFactory per chain.
 *
 * The factory is the only thing deployed here. Each class is a ClassToken that a teacher
 * creates later through the factory, so there is no per-class parameter at deploy time.
 *
 * Parameters (see ignition/parameters.classroom.*.json):
 *   - admin:                owner of the factory; manages invite codes and the class cap.
 *                           It has no power over any class.
 *   - inviteCodeHash:       keccak256(bytes(code)) of the launch invite code. Only the hash
 *                           is on chain; the code word is shared off chain.
 *   - inviteUses:           how many classes the code can open before it is exhausted.
 *   - maxClassesPerTeacher: per-teacher class cap.
 */
export default buildModule("ClassFactoryModule", (m) => {
  const admin = m.getParameter("admin");
  const inviteCodeHash = m.getParameter("inviteCodeHash");
  const inviteUses = m.getParameter("inviteUses", 100);
  const maxClassesPerTeacher = m.getParameter("maxClassesPerTeacher", 5);

  const factory = m.contract("ClassFactory", [admin]);

  // The deploying account is the admin, so both calls are authorized by the deployment key.
  m.call(factory, "setInviteCode", [inviteCodeHash, inviteUses]);
  m.call(factory, "setMaxClassesPerTeacher", [maxClassesPerTeacher]);

  return { factory };
});
