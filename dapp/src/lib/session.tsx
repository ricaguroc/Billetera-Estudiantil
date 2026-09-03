"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createPublicClient,
  createWalletClient,
  http,
  type Hex,
  type PrivateKeyAccount,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

import { deriveTeacherKey } from "@/lib/identity";
import {
  createKeystore,
  nameHash as hashName,
  rekeyKeystore,
  unlockKeystore,
} from "@/lib/keystore";
import { token } from "@/lib/token";

export type Role = "student" | "teacher";

export type Session = {
  role: Role;
  account: PrivateKeyAccount;
  /**
   * Kept alongside the account so a student can change their password without signing in
   * again — re-encrypting needs the key itself, not just something that can sign.
   *
   * This is not a new exposure: the key already sits in `localStorage`, because the
   * alternative is asking a teenager to retype a password on every page load.
   */
  privateKey: Hex;
  /** The name the student typed, as they typed it. "Docente" for the teacher. */
  displayName: string;
  /** The class this session belongs to. `null` for the teacher, who spans every class. */
  classId: number | null;
  /** Index of the student's keystore on chain. `null` for the teacher, who publishes none. */
  nameHash: Hex | null;
  /**
   * Set only between generating a brand new account and getting it on chain. `JoinClass`
   * reads it, publishes it, and it is never seen again.
   */
  pendingKeystore: Hex | null;
};

type StoredSession = {
  role: Role;
  privateKey: Hex;
  displayName: string;
  classId: number | null;
  nameHash: Hex | null;
};

/**
 * Bumped from v1 deliberately. Sessions written by the old build hold keys derived from a
 * student's name, and those accounts no longer exist on any roster — restoring one would
 * strand somebody in an account the contract does not know, with no way to tell why.
 */
const STORAGE_KEY = "criptoclase.session.v2";

/** Thrown when a name has never been enrolled in the class being signed in to. */
export class StudentNotEnrolledError extends Error {
  constructor() {
    super("Ese nombre todavía no está anotado en esta clase.");
    this.name = "StudentNotEnrolledError";
  }
}

/** Thrown when a name is already taken by somebody holding a different password. */
export class NameAlreadyTakenError extends Error {
  constructor() {
    super("Ese nombre ya está anotado en esta clase.");
    this.name = "NameAlreadyTakenError";
  }
}

type SessionContextValue = {
  session: Session | null;
  /** True while the stored session is still being read; never true during SSR. */
  isRestoring: boolean;
  /** Opens an existing account: reads its keystore from the chain and decrypts it. */
  signInStudent(
    classId: number,
    fullName: string,
    password: string,
  ): Promise<Session>;
  /** Creates a brand new account. The caller must then publish `pendingKeystore`. */
  enrollStudent(
    classId: number,
    fullName: string,
    password: string,
  ): Promise<Session>;
  /** Marks the pending keystore as published, so `JoinClass` stops offering it. */
  clearPendingKeystore(): void;
  /** Re-encrypts the current key under a new password. Returns the blob to publish. */
  changePassword(newPassword: string): Promise<Hex>;
  signInTeacher(passphrase: string): Promise<Session>;
  signOut(): void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Reads for the sign-in screen, before anybody holds a key.
 *
 * Separate from wagmi on purpose: wagmi's hooks are React-shaped, and a keystore has to be
 * fetched in the middle of an async submit handler, not on render.
 */
const publicClient = createPublicClient({ chain: hardhat, transport: http() });

/**
 * Holds the key the current user signs with.
 *
 * There is no wallet extension in this app. A student's key is decrypted here from the
 * ciphertext the contract stores (`keystore.ts`); a teacher's is derived from their
 * passphrase (`identity.ts`). Either way it lives only in this provider and in
 * `localStorage`, and either way it can be reproduced — so clearing it costs nothing.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);

  // Read on the client only. The server has no localStorage, and reading it while
  // rendering would produce a hydration mismatch.
  //
  // `react-hooks/set-state-in-effect` objects to the two setState calls below, and it is
  // right to object in general — but the cascade it warns about is exactly what has to
  // happen once here. The server cannot know whether anybody is signed in, so the first
  // client render must match it (`isRestoring`, which the page renders as a spinner);
  // only after mounting can the stored session be read and the truth settle. Moving this
  // into a lazy `useState` initialiser would make the first client render disagree with
  // the server's and break hydration, which is the bug this shape exists to avoid.
  //
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as StoredSession;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
        setSession({
          ...parsed,
          account: privateKeyToAccount(parsed.privateKey),
          pendingKeystore: null,
        });
      }
    } catch {
      // A corrupt or half-written entry is not worth recovering: signing in again
      // reproduces the same account.
      window.localStorage.removeItem(STORAGE_KEY);
    }
    setIsRestoring(false);
  }, []);

  const remember = useCallback(
    (next: Omit<Session, "account">): Session => {
      const full: Session = {
        ...next,
        account: privateKeyToAccount(next.privateKey),
      };

      setSession(full);
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          role: full.role,
          privateKey: full.privateKey,
          displayName: full.displayName,
          classId: full.classId,
          nameHash: full.nameHash,
        } satisfies StoredSession),
      );

      return full;
    },
    [],
  );

  const signInStudent = useCallback(
    async (classId: number, fullName: string, password: string) => {
      const nameHash = hashName(fullName);

      const keystore = await publicClient.readContract({
        ...token,
        functionName: "getKeystore",
        args: [BigInt(classId), nameHash],
      });

      if (!keystore.exists) {
        throw new StudentNotEnrolledError();
      }

      // Throws WrongPasswordError on a bad password. AES-GCM authenticates, so this is a
      // real answer and not a guess about whether the plaintext looks like a key.
      const privateKey = await unlockKeystore(keystore.blob, password);

      return remember({
        role: "student",
        privateKey,
        displayName: fullName.trim(),
        classId,
        nameHash,
        pendingKeystore: null,
      });
    },
    [remember],
  );

  const enrollStudent = useCallback(
    async (classId: number, fullName: string, password: string) => {
      const nameHash = hashName(fullName);

      // Checked here as well as in the contract, because losing this race costs a student
      // a confusing revert instead of a sentence telling them the name is taken.
      const existing = await publicClient.readContract({
        ...token,
        functionName: "getKeystore",
        args: [BigInt(classId), nameHash],
      });

      if (existing.exists) {
        throw new NameAlreadyTakenError();
      }

      const { privateKey, blob } = await createKeystore(password);

      return remember({
        role: "student",
        privateKey,
        displayName: fullName.trim(),
        classId,
        nameHash,
        pendingKeystore: blob,
      });
    },
    [remember],
  );

  const clearPendingKeystore = useCallback(() => {
    setSession((current) =>
      current ? { ...current, pendingKeystore: null } : current,
    );
  }, []);

  const changePassword = useCallback(
    async (newPassword: string) => {
      if (!session) {
        throw new Error("Nobody is signed in.");
      }

      // The same key, in a new box. The address and the balance do not move — which is
      // the entire reason the key was generated rather than derived from a password.
      return rekeyKeystore(session.privateKey, newPassword);
    },
    [session],
  );

  const signInTeacher = useCallback(
    async (passphrase: string) => {
      const privateKey = await deriveTeacherKey(passphrase);

      return remember({
        role: "teacher",
        privateKey,
        displayName: "Docente",
        classId: null,
        nameHash: null,
        pendingKeystore: null,
      });
    },
    [remember],
  );

  const signOut = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setSession(null);
  }, []);

  const value = useMemo(
    () => ({
      session,
      isRestoring,
      signInStudent,
      enrollStudent,
      clearPendingKeystore,
      changePassword,
      signInTeacher,
      signOut,
    }),
    [
      session,
      isRestoring,
      signInStudent,
      enrollStudent,
      clearPendingKeystore,
      changePassword,
      signInTeacher,
      signOut,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession must be used inside a SessionProvider");
  }
  return value;
}

/**
 * A viem wallet client bound to the signed-in account, or `null` when nobody is signed in.
 *
 * This is what replaces MetaMask. Because the key is local, viem signs the transaction here
 * and sends it already signed — there is no popup and nothing to approve.
 */
export function useWalletClient(): WalletClient | null {
  const { session } = useSession();

  return useMemo(() => {
    if (!session) return null;
    return createWalletClient({
      account: session.account,
      chain: hardhat,
      transport: http(),
    });
  }, [session]);
}
