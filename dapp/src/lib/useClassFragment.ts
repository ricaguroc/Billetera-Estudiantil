"use client";

import { useEffect, useState } from "react";

import { isVoucherFragment } from "@/lib/voucherKeys";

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
export function useClassFragment(): string | null | undefined {
  const [fragment, setFragment] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const read = () => {
      const raw = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
      // A voucher link (`v1.<key>`) belongs to the /claim route. Reading it here would try
      // to resolve the card key as a class name, so it counts as "no class fragment".
      setFragment(raw.length > 0 && !isVoucherFragment(raw) ? raw : null);
    };

    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return fragment;
}
