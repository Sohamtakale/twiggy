"use client";
import { useState } from "react";
import { api, messageOf } from "@/lib/client";
import { useReady } from "@/lib/ready";

/** Creates a throwaway account so anyone can try Genie in one tap. */
export function GuestButton() {
  const [busy, setBusy] = useState(false);
  const ready = useReady();
  const [error, setError] = useState("");
  async function start() {
    setBusy(true);
    try {
      await api("/api/auth/sign-up/email", "POST", { name: "Guest", email: `guest-${crypto.randomUUID()}@guest.invalid`, password: crypto.randomUUID() });
      location.href = "/profile?first=1";
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  }
  return <><button className="button" onClick={start} disabled={busy || !ready}>{busy ? "Setting up…" : "Try as a guest"}</button>{error && <p className="error" role="alert">{error}</p>}</>;
}
