"use client";
import { api } from "@/lib/client";

export function SignOut() {
  return <button className="link" onClick={async () => { await api("/api/auth/sign-out", "POST", {}).catch(() => {}); location.href = "/"; }}>Sign out</button>;
}
