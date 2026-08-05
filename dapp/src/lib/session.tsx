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
import { createWalletClient, http, type PrivateKeyAccount, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

import { deriveStudentKey, deriveTeacherKey } from "@/lib/identity";

export type Role = "student" | "teacher";

type Session = {
  role: Role;
  account: PrivateKeyAccount;
  /** The name the student typed, kept to register it on chain on first sign-in. */
  displayName: string;
};

type StoredSession = {
  role: Role;
  privateKey: `0x${string}`;
  displayName: string;
};

const STORAGE_KEY = "criptoclase.session.v1";

type SessionContextValue = {
  session: Session | null;
  /** `null` while the stored session is still being read; never true during SSR. */
  isRestoring: boolean;
  signInStudent(fullName: string, enrolmentKey: string): Promise<Session>;
  signInTeacher(passphrase: string): Promise<Session>;
  signOut(): void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Holds the key the current user signs with.
 *
 * There is no wallet extension in this app. The key is derived in the browser (see
 * `identity.ts`) and lives only here and in `localStorage`. Storing it is a convenience,
 * not a requirement: clearing it costs nothing, because typing the same inputs derives the
 * very same key again.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);

  // Read on the client only. The server has no localStorage, and reading it while
  // rendering would produce a hydration mismatch.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const { role, privateKey, displayName } = JSON.parse(
          stored,
        ) as StoredSession;
        setSession({
          role,
          displayName,
          account: privateKeyToAccount(privateKey),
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
    (role: Role, privateKey: `0x${string}`, displayName: string) => {
      const next: Session = {
        role,
        displayName,
        account: privateKeyToAccount(privateKey),
      };

      setSession(next);
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ role, privateKey, displayName } satisfies StoredSession),
      );

      return next;
    },
    [],
  );

  const signInStudent = useCallback(
    async (fullName: string, enrolmentKey: string) => {
      const privateKey = await deriveStudentKey(fullName, enrolmentKey);
      return remember("student", privateKey, fullName.trim());
    },
    [remember],
  );

  const signInTeacher = useCallback(
    async (passphrase: string) => {
      const privateKey = await deriveTeacherKey(passphrase);
      return remember("teacher", privateKey, "Teacher");
    },
    [remember],
  );

  const signOut = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setSession(null);
  }, []);

  const value = useMemo(
    () => ({ session, isRestoring, signInStudent, signInTeacher, signOut }),
    [session, isRestoring, signInStudent, signInTeacher, signOut],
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
