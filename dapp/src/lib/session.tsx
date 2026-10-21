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
  keccak256,
  toBytes,
  type Hex,
  type PrivateKeyAccount,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

import {
  classNameHash,
  createKeystore,
  nameHash as hashName,
  rekeyKeystore,
  unlockKeystore,
} from "@/lib/keystore";
import { rpcUrl } from "@/lib/rpcUrl";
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
  /** The name the person typed, as they typed it — for a student and a teacher alike. */
  displayName: string;
  /** The class this session belongs to. `null` for the teacher, who spans every class. */
  classId: number | null;
  /**
   * Index of this account's keystore on chain. A student's is scoped to their class; a
   * teacher's is global. `null` only in the brief window before a name has been chosen.
   */
  nameHash: Hex | null;
  /**
   * Set only between generating a brand new account and getting it on chain. `JoinClass`
   * (student) and `CreateClass` (teacher) read it, publish it, and it is never seen again.
   */
  pendingKeystore: Hex | null;
  /**
   * A class a brand new teacher is about to open, held between generating their key and
   * the `createClass` transaction that both registers them and opens the class. `null`
   * for everyone else. `CreateClass` reads it and clears it once the class is on chain.
   */
  pendingClass: { code: string; name: string; initialSupply: number } | null;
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

/** Thrown when a teacher tries to sign in under a name that was never registered. */
export class TeacherNotRegisteredError extends Error {
  constructor() {
    super("Ese nombre de docente todavía no tiene una cuenta.");
    this.name = "TeacherNotRegisteredError";
  }
}

/** Thrown when a new teacher picks a name another teacher already holds. */
export class TeacherNameTakenError extends Error {
  constructor() {
    super("Ese nombre de docente ya está en uso.");
    this.name = "TeacherNameTakenError";
  }
}

/** Thrown when the invite code a teacher offers is not one the admin has enabled. */
export class InvalidClassCodeError extends Error {
  constructor() {
    super("El código de la clase no es válido.");
    this.name = "InvalidClassCodeError";
  }
}

/** Thrown when a class name is already taken by another class (names are globally unique). */
export class ClassNameTakenError extends Error {
  constructor() {
    super("Ya existe una clase con ese nombre.");
    this.name = "ClassNameTakenError";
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
  /** Opens an existing teacher account: reads its keystore from the chain and decrypts it. */
  signInTeacher(fullName: string, password: string): Promise<Session>;
  /**
   * Creates a brand new teacher account and stages the class they are about to open. The
   * caller must then submit `createClass` with `pendingKeystore` and `pendingClass`.
   */
  registerTeacherClass(
    fullName: string,
    password: string,
    code: string,
    className: string,
    initialSupply: number,
  ): Promise<Session>;
  /** Marks the staged class as opened, so `CreateClass` stops resubmitting it. */
  clearPendingClass(): void;
  signOut(): void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Reads for the sign-in screen, before anybody holds a key.
 *
 * Separate from wagmi on purpose: wagmi's hooks are React-shaped, and a keystore has to be
 * fetched in the middle of an async submit handler, not on render.
 */
const publicClient = createPublicClient({ chain: hardhat, transport: http(rpcUrl()) });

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
          pendingClass: null,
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
        pendingClass: null,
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
        pendingClass: null,
      });
    },
    [remember],
  );

  const clearPendingKeystore = useCallback(() => {
    setSession((current) =>
      current ? { ...current, pendingKeystore: null } : current,
    );
  }, []);

  const clearPendingClass = useCallback(() => {
    setSession((current) =>
      current ? { ...current, pendingClass: null } : current,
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
    async (fullName: string, password: string) => {
      const nameHash = hashName(fullName);

      const keystore = await publicClient.readContract({
        ...token,
        functionName: "getTeacherKeystore",
        args: [nameHash],
      });

      if (!keystore.exists) {
        throw new TeacherNotRegisteredError();
      }

      // Throws WrongPasswordError on a bad password: AES-GCM authenticates, so a wrong
      // password fails to decrypt rather than yielding a plausible-looking wrong key.
      const privateKey = await unlockKeystore(keystore.blob, password);

      return remember({
        role: "teacher",
        privateKey,
        displayName: fullName.trim(),
        classId: null,
        nameHash,
        pendingKeystore: null,
        pendingClass: null,
      });
    },
    [remember],
  );

  const registerTeacherClass = useCallback(
    async (
      fullName: string,
      password: string,
      code: string,
      className: string,
      initialSupply: number,
    ) => {
      const nameHash = hashName(fullName);

      // Verified before anything is committed. The `createClass` transaction checks the
      // code too, but catching it here keeps a teacher from being staged into a class whose
      // transaction can only revert — and from being stranded signed in with nothing to run.
      const codeEnabled = await publicClient.readContract({
        ...token,
        functionName: "isClassCodeEnabled",
        args: [keccak256(toBytes(code))],
      });

      if (!codeEnabled) {
        throw new InvalidClassCodeError();
      }

      // The class name must be free too — names are globally unique so a link can carry
      // one. Checked here so the teacher is never staged into a class whose transaction can
      // only revert. `createClass` enforces it again on chain.
      const [classNameTaken] = await publicClient.readContract({
        ...token,
        functionName: "classByNameHash",
        args: [classNameHash(className)],
      });

      if (classNameTaken) {
        throw new ClassNameTakenError();
      }

      // Rejected here as well as in the contract, so a teacher picking a taken name gets a
      // sentence instead of a raw revert after they have already chosen a password.
      const existing = await publicClient.readContract({
        ...token,
        functionName: "getTeacherKeystore",
        args: [nameHash],
      });

      if (existing.exists) {
        throw new TeacherNameTakenError();
      }

      const { privateKey, blob } = await createKeystore(password);

      return remember({
        role: "teacher",
        privateKey,
        displayName: fullName.trim(),
        classId: null,
        nameHash,
        pendingKeystore: blob,
        pendingClass: { code, name: className.trim(), initialSupply },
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
      registerTeacherClass,
      clearPendingClass,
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
      registerTeacherClass,
      clearPendingClass,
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
      transport: http(rpcUrl()),
    });
  }, [session]);
}
