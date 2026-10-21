"use client";

import { useEffect, useRef, useState } from "react";
import type { Hex } from "viem";

import { parseVoucherFragment } from "@/lib/voucherKeys";

/**
 * Reads the card key from the URL fragment, then removes it from the address bar.
 *
 * The key lives only in React state from here on. It is never written to storage or logged:
 * a reload therefore loses it and the card has to be scanned again, which is the cheap price
 * of not leaving a spendable key in the browser history or a bookmark.
 *
 * A later `hashchange` (another card opened in the same tab) replaces the key and is stripped
 * the same way.
 *
 * Returns `undefined` until the fragment has been read (first client render), `null` if the
 * URL held no valid card key, and the key otherwise.
 */
export function useVoucherFragment(): Hex | null | undefined {
  const [cardKey, setCardKey] = useState<Hex | null | undefined>(undefined);
  // React strict mode runs effects twice in development. The second run would find the
  // fragment already stripped, so the first read is kept here.
  const read = useRef<Hex | null | undefined>(undefined);

  useEffect(() => {
    if (read.current !== undefined) {
      setCardKey(read.current);
    } else {
      const key = parseVoucherFragment(window.location.hash);
      read.current = key;
      if (key) stripFragment();
      setCardKey(key);
    }

    function onHashChange() {
      const hash = window.location.hash;
      if (!hash) return;
      const key = parseVoucherFragment(hash);
      read.current = key;
      if (key) stripFragment();
      setCardKey(key);
    }

    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return cardKey;
}

function stripFragment() {
  // Replace rather than assign, so the key is not left as a history entry either. The
  // current history.state is kept: Next's router stores its own bookkeeping there.
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search,
  );
}
