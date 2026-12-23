import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";

/** For pages: the signed-in user, or a redirect to the login page. */
export async function requireUser() {
  const session = await (await getAuth()).api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  return session.user;
}
