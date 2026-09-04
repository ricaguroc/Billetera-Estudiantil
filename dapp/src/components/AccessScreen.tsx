"use client";

import { useEffect, useState } from "react";

import { isCompleteName } from "@/lib/identity";
import { isAcceptablePassword, MIN_PASSWORD_LENGTH, WrongPasswordError } from "@/lib/keystore";
import {
  ClassNameTakenError,
  InvalidClassCodeError,
  NameAlreadyTakenError,
  StudentNotEnrolledError,
  TeacherNameTakenError,
  TeacherNotRegisteredError,
  useSession,
} from "@/lib/session";
import { useClass, useClassIdByName } from "@/lib/useClasses";

/**
 * Reads which class this link points to from the URL fragment.
 *
 * The fragment used to carry a secret enrolment key, which is why it lived where a browser
 * never sends it to a server. That secret is gone — a password now protects each account,
 * so the classId here is just routing information, no more sensitive than a query string
 * would be. It stays in the fragment anyway so an old bookmark or QR code keeps resolving.
 *
 * Returns the raw fragment text — a class name slug (e.g. "3ro-b-matematica") or, for an
 * old link, a bare id. `useClassIdByName` turns it into a classId. `undefined` means the
 * fragment has not been read yet (first client render); `null` means it was empty.
 */
function useClassFragment(): string | null | undefined {
  const [fragment, setFragment] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const read = () => {
      const raw = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
      setFragment(raw.length > 0 ? raw : null);
    };

    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return fragment;
}

export function AccessScreen() {
  const [mode, setMode] = useState<"student" | "teacher">("student");
  const fragment = useClassFragment();
  // The link carries the class name; resolve it to the id everything else is keyed on. A
  // purely numeric fragment (an old link) is taken as the id directly.
  const classId = useClassIdByName(fragment);

  return (
    <section className="flex w-full max-w-md flex-col gap-6">
      {mode === "student" ? <StudentAccess classId={classId} /> : <TeacherSignIn />}

      <button
        type="button"
        onClick={() => setMode(mode === "student" ? "teacher" : "student")}
        className="self-center text-xs underline opacity-60"
      >
        {mode === "student" ? "Soy el/la docente" : "Soy estudiante"}
      </button>
    </section>
  );
}

function StudentAccess({ classId }: { classId: number | null | undefined }) {
  // Explicit rather than inferred from whether the name looks new: a typo while signing in
  // must read as "that name is not enrolled," never as a silent offer to start a second,
  // empty account under a name that already exists.
  const [wantsToEnroll, setWantsToEnroll] = useState(false);
  const { classData, isLoading: isClassLoading, error: classError } = useClass(classId);

  if (classId === undefined) {
    return <p className="text-sm opacity-70">Cargando…</p>;
  }

  if (classId === null) {
    return (
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-2xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Necesitás el enlace o el código QR que te compartió tu docente para
          entrar a la clase. Pedíselo si todavía no lo tenés.
        </p>
      </div>
    );
  }

  // `getClass` now reverts ClassNotFound on a bad id instead of returning an empty struct,
  // so a stale or mistyped fragment (e.g. `#999`) has to be caught here — before the name
  // and password form ever renders, and well before it could reach `getKeystore` for a
  // class that was never there to begin with.
  if (isClassLoading) {
    return <p className="text-sm opacity-70">Cargando la clase…</p>;
  }

  if (classError || !classData) {
    return (
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-2xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          No encontramos esa clase. Revisá el enlace con tu docente.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">{classData.name}</p>
      </div>

      {wantsToEnroll ? (
        <StudentEnroll classId={classId} />
      ) : (
        <StudentSignIn classId={classId} />
      )}

      <button
        type="button"
        onClick={() => setWantsToEnroll(!wantsToEnroll)}
        className="self-center text-xs underline opacity-60"
      >
        {wantsToEnroll ? "Ya tengo cuenta" : "Es mi primera vez"}
      </button>
    </div>
  );
}

function StudentSignIn({ classId }: { classId: number }) {
  const { signInStudent } = useSession();

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isValid = isCompleteName(fullName) && password.length > 0;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    setIsBusy(true);
    setError(null);
    try {
      await signInStudent(classId, fullName, password);
    } catch (cause) {
      if (cause instanceof StudentNotEnrolledError) {
        setError(
          "Ese nombre no está anotado en esta clase. Revisá cómo lo escribiste, o elegí «Es mi primera vez» si todavía no te anotaste.",
        );
      } else if (cause instanceof WrongPasswordError) {
        setError("La contraseña no es correcta.");
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-xs opacity-70">
        Nombre y apellido
        <input
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Juan Pérez"
          autoComplete="name"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Contraseña
        <input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type="password"
          autoComplete="current-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Ingresando…" : "Ingresar"}
      </button>

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}

function StudentEnroll({ classId }: { classId: number }) {
  const { enrollStudent } = useSession();

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const isValid =
    isCompleteName(fullName) && isAcceptablePassword(password) && passwordsMatch;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    setIsBusy(true);
    setError(null);
    try {
      await enrollStudent(classId, fullName, password);
    } catch (cause) {
      if (cause instanceof NameAlreadyTakenError) {
        setError(
          "Ese nombre ya está anotado en esta clase. Si es tuyo, elegí «Ya tengo cuenta».",
        );
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-xs opacity-70">
        Nombre y apellido
        <input
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Juan Pérez"
          autoComplete="name"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Contraseña
        <input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Repetir contraseña
        <input
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <p className="text-xs opacity-60">
        No hay forma de recuperar la contraseña: nadie puede leerla, ni siquiera
        el/la docente. Si la olvidás, el/la docente va a tener que liberar tu
        nombre y vas a tener que anotarte de nuevo — y pedir que te repongan los
        puntos ganados hasta ese momento.
      </p>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Preparando tu cuenta…" : "Crear cuenta"}
      </button>

      {fullName.length > 0 && !isCompleteName(fullName) && (
        <p className="text-xs opacity-60">
          Hacen falta nombre y apellido — dos estudiantes pueden compartir un
          apellido.
        </p>
      )}
      {password.length > 0 && !isAcceptablePassword(password) && (
        <p className="text-xs opacity-60">
          La contraseña debe tener al menos {MIN_PASSWORD_LENGTH} caracteres.
        </p>
      )}
      {confirmPassword.length > 0 && !passwordsMatch && (
        <p className="text-xs opacity-60">Las contraseñas no coinciden.</p>
      )}

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}

/**
 * A teacher no longer memorises a passphrase. They authenticate with a name and password
 * — the same encrypted-keystore mechanism a student uses — so this screen has the same two
 * shapes a student's does: sign in to an existing account, or open a brand new one.
 *
 * The difference is what "new" means. A student joins a class that already exists; a teacher
 * *creates* one. Opening a class is what registers the teacher, so the create form asks for
 * the class up front, along with the invite code that authorises opening it at all.
 */
function TeacherSignIn() {
  const [mode, setMode] = useState<"signin" | "create">("signin");

  return (
    <div className="flex flex-col gap-4">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">Docente</h1>
        <p className="text-sm opacity-70">
          {mode === "signin"
            ? "Entrá con tu nombre y contraseña."
            : "Creá una clase nueva con el código del colegio."}
        </p>
      </div>

      {mode === "signin" ? <TeacherSignInForm /> : <TeacherCreateForm />}

      <button
        type="button"
        onClick={() => setMode(mode === "signin" ? "create" : "signin")}
        className="self-center text-xs underline opacity-60"
      >
        {mode === "signin" ? "Crear una clase nueva" : "Ya tengo cuenta"}
      </button>
    </div>
  );
}

function TeacherSignInForm() {
  const { signInTeacher } = useSession();

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isValid = isCompleteName(fullName) && password.length > 0;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    setIsBusy(true);
    setError(null);
    try {
      await signInTeacher(fullName, password);
    } catch (cause) {
      if (cause instanceof TeacherNotRegisteredError) {
        setError(
          "Ese nombre todavía no tiene cuenta. Si sos docente nuevo, elegí «Crear una clase nueva».",
        );
      } else if (cause instanceof WrongPasswordError) {
        setError("Contraseña incorrecta.");
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-xs opacity-70">
        Nombre y apellido
        <input
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Ana Pérez"
          autoComplete="name"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Contraseña
        <input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type="password"
          autoComplete="current-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Abriendo tu cuenta…" : "Ingresar"}
      </button>

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}

function TeacherCreateForm() {
  const { registerTeacherClass } = useSession();

  const [code, setCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [className, setClassName] = useState("");
  const [cap, setCap] = useState("100");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedCap = Number(cap);
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const isValid =
    code.trim().length > 0 &&
    isCompleteName(fullName) &&
    isAcceptablePassword(password) &&
    passwordsMatch &&
    className.trim().length > 0 &&
    Number.isInteger(parsedCap) &&
    parsedCap > 0;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) return;

    setIsBusy(true);
    setError(null);
    try {
      // Staging only: this generates the key and checks the code. The class itself is
      // opened by the `createClass` transaction that `CreateClass` fires next.
      await registerTeacherClass(fullName, password, code.trim(), className, parsedCap);
    } catch (cause) {
      if (cause instanceof InvalidClassCodeError) {
        setError("El código no es válido. Pedíselo a quien administra el sistema.");
      } else if (cause instanceof ClassNameTakenError) {
        setError("Ya existe una clase con ese nombre. Elegí uno distinto.");
      } else if (cause instanceof TeacherNameTakenError) {
        setError(
          "Ese nombre de docente ya está en uso. Si es tuyo, elegí «Ya tengo cuenta».",
        );
      } else {
        setError((cause as Error).message);
      }
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-xs opacity-70">
        Código del colegio
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="el código que te dieron"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Tu nombre y apellido
        <input
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Ana Pérez"
          autoComplete="name"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Contraseña
        <input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Repetir contraseña
        <input
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          type="password"
          autoComplete="new-password"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <label className="flex flex-col gap-1 text-xs opacity-70">
          Nombre de la clase
          <input
            value={className}
            onChange={(event) => setClassName(event.target.value)}
            placeholder="3ro B - Matemática"
            className="rounded border px-3 py-2 text-base"
          />
        </label>

        <label className="flex w-24 flex-col gap-1 text-xs opacity-70">
          Tope
          <input
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            inputMode="numeric"
            className="rounded border px-3 py-2 text-base"
          />
        </label>
      </div>

      <p className="text-xs opacity-60">
        No hay forma de recuperar la contraseña: nadie puede leerla. Si la
        olvidás, perdés el acceso a administrar tus clases.
      </p>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Preparando tu cuenta…" : "Crear clase y cuenta"}
      </button>

      {fullName.length > 0 && !isCompleteName(fullName) && (
        <p className="text-xs opacity-60">Hacen falta nombre y apellido.</p>
      )}
      {password.length > 0 && !isAcceptablePassword(password) && (
        <p className="text-xs opacity-60">
          La contraseña debe tener al menos {MIN_PASSWORD_LENGTH} caracteres.
        </p>
      )}
      {confirmPassword.length > 0 && !passwordsMatch && (
        <p className="text-xs opacity-60">Las contraseñas no coinciden.</p>
      )}

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}
