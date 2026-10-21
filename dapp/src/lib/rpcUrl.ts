/**
 * Absolute URL of the `/rpc` proxy.
 *
 * viem's `http()` hands the URL to `fetch`, which resolves a relative path in a browser but
 * not on the server. Building it from `window.location.origin` keeps it working from any
 * host the page was opened on. The server-side fallback is never fetched: every request
 * in this app is issued from the browser.
 */
export function rpcUrl(): string {
  return typeof window === "undefined" ? "/rpc" : `${window.location.origin}/rpc`;
}
