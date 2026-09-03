"use client";

import { useEffect, useState } from "react";

import { isCompleteName } from "@/lib/identity";
import { isAcceptablePassword, MIN_PASSWORD_LENGTH, WrongPasswordError } from "@/lib/keystore";
import { generatePassphrase } from "@/lib/passphrase";
import {
  NameAlreadyTakenError,
  StudentNotEnrolledError,
  useSession,
} from "@/lib/session";
import { useClass } from "@/lib/useClasses";

/**
 * Reads which class this link points to from the URL fragment.
 *
 * The fragment used to carry a secret enrolment key, which is why it lived where a browser
 * never sends it to a server. That secret is gone — a password now protects each account,
 * so the classId here is just routing information, no more sensitive than a query string
 * would be. It stays in the fragment anyway so an old bookmark or QR code keeps resolving.
 */
function useClassIdFragment(): number | null | undefined {
  const [classId, setClassId] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    const read = () => {
      const raw = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
      const parsed = Number(raw);
      setClassId(
        raw.length > 0 && Number.isInteger(parsed) && parsed >= 0 ? parsed : null,
      );
    };

    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return classId;
}

export function AccessScreen() {
  const [mode, setMode] = useState<"student" | "teacher">("student");
  const classId = useClassIdFragment();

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

function TeacherSignIn() {
  const { signInTeacher } = useSession();

  const [passphrase, setPassphrase] = useState("");
  const [generated, setGenerated] = useState<string | null>(null);
  const [hasWrittenDown, setHasWrittenDown] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (passphrase.trim().length === 0) return;

    setIsBusy(true);
    setError(null);
    try {
      await signInTeacher(passphrase);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setIsBusy(false);
    }
  }

  function handleGenerate() {
    const phrase = generatePassphrase();
    setGenerated(phrase);
    setPassphrase(phrase);
    setHasWrittenDown(false);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">Docente</h1>
        <p className="text-sm opacity-70">
          Tu frase es tu clave. No queda guardada en ningún lado más que en tu
          papel.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Frase
        <textarea
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value);
            setGenerated(null);
          }}
          rows={3}
          placeholder="diez palabras"
          className="rounded border px-3 py-2 font-mono text-sm"
        />
      </label>

      {generated && (
        <div className="flex flex-col gap-2 rounded border border-amber-500/50 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">Anotá estas palabras ahora.</p>
          <p className="text-xs opacity-80">
            No hay forma de recuperarlas. Si se pierden, el contrato de la clase
            queda sin quien lo administre — nadie va a poder otorgar ni aprobar
            nada nunca más.
          </p>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={hasWrittenDown}
              onChange={(event) => setHasWrittenDown(event.target.checked)}
            />
            Las anoté en papel.
          </label>
        </div>
      )}

      <button
        type="submit"
        disabled={
          passphrase.trim().length === 0 ||
          isBusy ||
          (generated !== null && !hasWrittenDown)
        }
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Derivando tu clave…" : "Ingresar"}
      </button>

      <button
        type="button"
        onClick={handleGenerate}
        className="text-xs underline opacity-60"
      >
        Generar una frase nueva
      </button>

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}
