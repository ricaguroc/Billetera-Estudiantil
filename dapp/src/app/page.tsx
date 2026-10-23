import { redirect } from "next/navigation";

/**
 * The classroom console lives at `/classroom` with its own layout and wallet providers.
 * The root path simply forwards there.
 */
export default function Home() {
  redirect("/classroom");
}
