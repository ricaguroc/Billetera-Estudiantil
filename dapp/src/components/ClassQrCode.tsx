"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

import { slugify } from "@/lib/identity";
import { useClass } from "@/lib/useClasses";

type Props = { classId: number };

/**
 * The link and QR code a teacher hands out to open a class.
 *
 * The classId used to travel alongside a generated enrolment key that doubled as a secret
 * derivation salt — anyone who read it could derive every student's account. That key is
 * gone: a student's private key is now random and only their password unlocks it (see
 * `keystore.ts`), so the classId left here is routing information, nothing more. It still
 * rides in the URL fragment rather than a query string, only so an old bookmark or QR code
 * keeps resolving — there is no longer anything in this link worth keeping out of a server
 * log.
 */
export function ClassQrCode({ classId }: Props) {
  const [qr, setQr] = useState<string | null>(null);
  // Lazy initializer rather than an effect: this component only ever mounts after the
  // teacher has signed in and picked a class, both client-side interactions, so by the
  // time it renders `window` is always defined — there is no server-rendered version of
  // this component for a later effect to reconcile against.
  const [origin] = useState(() => window.location.origin + window.location.pathname);
  const [copied, setCopied] = useState(false);

  const { classData } = useClass(classId);

  // The link carries the class name, resolved back to this class on the way in (names are
  // unique, enforced on chain). Until the name loads, fall back to the id — also valid,
  // since a purely numeric fragment is accepted as an id directly.
  const slug = classData ? slugify(classData.name) : "";
  const link = `${origin}#${slug || classId}`;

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
      <h2 className="text-sm font-medium">Acceso a la clase</h2>

      {qr && (
        // A data: URL from the `qrcode` package, not an optimizable remote asset.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={qr}
          alt="Código QR que lleva a esta clase"
          className="mx-auto w-56 rounded bg-white p-2"
        />
      )}

      <p className="font-mono text-xs break-all opacity-70">{link}</p>

      <button
        type="button"
        onClick={handleCopy}
        className="rounded border px-4 py-2 text-sm"
      >
        {copied ? "Copiado" : "Copiar el enlace de la clase"}
      </button>
    </section>
  );
}
