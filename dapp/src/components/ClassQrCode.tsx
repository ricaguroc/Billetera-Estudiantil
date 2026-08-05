"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

import { generatePassphrase } from "@/lib/passphrase";

const STORAGE_KEY = "criptoclase.enrolmentKey.v1";

/**
 * The link and QR code a teacher hands out to open the class.
 *
 * The enrolment key rides in the URL fragment, which browsers never send to a server, and
 * doubles as the salt that separates one class's derived accounts from another's. Two
 * classes with the same enrolment key would put every student with the same name into the
 * same wallet, which is why this defaults to generated words rather than something typed.
 *
 * It is not a secret the contract can enforce — nothing on chain can stay private. What
 * actually protects the system is that only the teacher may mint.
 */
export function ClassQrCode() {
  const [enrolmentKey, setEnrolmentKey] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);

  // Read on the client only: the server has neither localStorage nor a location.
  useEffect(() => {
    setOrigin(window.location.origin + window.location.pathname);
    setEnrolmentKey(
      window.localStorage.getItem(STORAGE_KEY) ??
        generatePassphrase(3).replace(/ /g, "-"),
    );
  }, []);

  useEffect(() => {
    if (!enrolmentKey) return;
    window.localStorage.setItem(STORAGE_KEY, enrolmentKey);
  }, [enrolmentKey]);

  const link = origin
    ? `${origin}#${encodeURIComponent(enrolmentKey)}`
    : "";

  useEffect(() => {
    if (!link) return;
    let active = true;

    QRCode.toDataURL(link, { width: 320, margin: 1 })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQr(null);
      });

    return () => {
      active = false;
    };
  }, [link]);

  async function handleCopy() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="flex w-full max-w-md flex-col gap-3 rounded border p-4">
      <h2 className="text-sm font-medium">Class access</h2>

      <label className="flex flex-col gap-1 text-xs opacity-70">
        Enrolment key
        <input
          value={enrolmentKey}
          onChange={(event) => setEnrolmentKey(event.target.value.trim())}
          className="rounded border px-3 py-2 font-mono text-sm"
        />
      </label>

      <p className="text-xs opacity-60">
        Changing this starts a new set of student accounts. Balances already
        earned stay with the old key.
      </p>

      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && (
        <img
          src={qr}
          alt="QR code linking to this class"
          className="mx-auto w-56 rounded bg-white p-2"
        />
      )}

      <p className="font-mono text-xs break-all opacity-70">{link}</p>

      <button
        type="button"
        onClick={handleCopy}
        className="rounded border px-4 py-2 text-sm"
      >
        {copied ? "Copied" : "Copy the class link"}
      </button>
    </section>
  );
}
