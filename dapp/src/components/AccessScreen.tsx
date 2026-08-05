"use client";

import { useEffect, useState } from "react";

import { isCompleteName } from "@/lib/identity";
import { generatePassphrase } from "@/lib/passphrase";
import { useSession } from "@/lib/session";

/**
 * Reads the class enrolment key from the URL fragment.
 *
 * The fragment (`#…`) is the one part of a URL browsers never send to a server, so the key
 * travels in a link the teacher shares and stops at the student's browser. It is a
 * derivation salt and a practical gate — not a secret the contract can enforce, since
 * nothing on a chain can stay private.
 */
function useEnrolmentKey() {
  const [key, setKey] = useState<string | null>(null);

  useEffect(() => {
    const read = () =>
      setKey(decodeURIComponent(window.location.hash.replace(/^#/, "")).trim());

    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return key;
}

export function AccessScreen() {
  const [mode, setMode] = useState<"student" | "teacher">("student");

  return (
    <section className="flex w-full max-w-md flex-col gap-6">
      {mode === "student" ? <StudentSignIn /> : <TeacherSignIn />}

      <button
        type="button"
        onClick={() => setMode(mode === "student" ? "teacher" : "student")}
        className="self-center text-xs underline opacity-60"
      >
        {mode === "student" ? "I am the teacher" : "I am a student"}
      </button>
    </section>
  );
}

function StudentSignIn() {
  const { signInStudent } = useSession();
  const enrolmentKey = useEnrolmentKey();

  const [fullName, setFullName] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasEnrolmentKey = Boolean(enrolmentKey);
  const isValid = isCompleteName(fullName) && hasEnrolmentKey;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid || !enrolmentKey) return;

    setIsBusy(true);
    setError(null);
    try {
      await signInStudent(fullName, enrolmentKey);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setIsBusy(false);
    }
  }

  // `null` means the fragment has not been read yet; only complain once it has.
  if (enrolmentKey === null) {
    return <p className="text-sm opacity-70">Loading…</p>;
  }

  if (!hasEnrolmentKey) {
    return (
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-2xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Open the link your teacher shared, or scan the class QR code. It carries
          the code that connects you to your class.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="text-center">
        <h1 className="text-2xl font-semibold">CriptoClase</h1>
        <p className="text-sm opacity-70">
          Type your name to enter. Nothing to install.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        First name and surname
        <input
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Juan Perez"
          autoComplete="name"
          className="rounded border px-3 py-2 text-base"
        />
      </label>

      <p className="text-xs opacity-60">
        Always type it the same way. Accents and capitals do not matter, but a
        different name is a different account.
      </p>

      <button
        type="submit"
        disabled={!isValid || isBusy}
        className="rounded border px-4 py-2 text-sm disabled:opacity-50"
      >
        {isBusy ? "Preparing your account…" : "Enter"}
      </button>

      {fullName.length > 0 && !isCompleteName(fullName) && (
        <p className="text-xs opacity-60">
          Both names are needed — two students can share a surname.
        </p>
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
        <h1 className="text-2xl font-semibold">Teacher</h1>
        <p className="text-sm opacity-70">
          Your passphrase is your key. It is not stored anywhere but on your paper.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Passphrase
        <textarea
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value);
            setGenerated(null);
          }}
          rows={3}
          placeholder="ten words"
          className="rounded border px-3 py-2 font-mono text-sm"
        />
      </label>

      {generated && (
        <div className="flex flex-col gap-2 rounded border border-amber-500/50 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">Write these words down now.</p>
          <p className="text-xs opacity-80">
            There is no way to reset them. Lose them and the class contract is
            unrecoverable — nobody can award or approve anything ever again.
          </p>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={hasWrittenDown}
              onChange={(event) => setHasWrittenDown(event.target.checked)}
            />
            I wrote them down on paper.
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
        {isBusy ? "Deriving your key…" : "Enter"}
      </button>

      <button
        type="button"
        onClick={handleGenerate}
        className="text-xs underline opacity-60"
      >
        Generate a new passphrase
      </button>

      {error && <p className="text-sm break-words text-red-500">{error}</p>}
    </form>
  );
}
