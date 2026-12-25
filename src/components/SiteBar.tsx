import { headers } from "next/headers";
import Link from "next/link";
import { getAuth } from "@/lib/auth";

/** The top bar of pages that anyone can open. It leads signed-in visitors back to their chat. */
export async function SiteBar() {
  const session = await (await getAuth()).api.getSession({ headers: await headers() });
  return (
    <header className="bar">
      <Link className="brand" href="/">Twiggy</Link>
      <Link className="button quiet small" href={session ? "/chat" : "/login"}>{session ? "Back to chat" : "Sign in"}</Link>
    </header>
  );
}
