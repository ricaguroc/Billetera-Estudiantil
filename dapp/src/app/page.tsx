import { redirect } from "next/navigation";

/**
 * The classroom console lives at `/classroom` with its own layout and wallet providers.
 * The root path simply forwards there; the legacy home page is removed in slice 7.
 */
export default function Home() {
  redirect("/classroom");
}
