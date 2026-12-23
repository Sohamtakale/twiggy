"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, messageOf } from "@/lib/client";
import { useReady } from "@/lib/ready";

export function AuthForm({ startNew }: { startNew: boolean }) {
  const [isNew, setNew] = useState(startNew);
  const ready = useReady();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError("");
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api(`/api/auth/${isNew ? "sign-up" : "sign-in"}/email`, "POST", f);
      location.href = isNew ? "/profile?first=1" : "/chat";
    } catch (err) { setError(messageOf(err)); setBusy(false); }
  }
  return (
    <>
      <Link className="brand" href="/">Twiggy</Link>
      <h1>{isNew ? "Create your account" : "Welcome back"}</h1>
      <form className="panel form" method="post" onSubmit={submit}>
        {isNew && <label>Name<input name="name" required autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={8} autoComplete={isNew ? "new-password" : "current-password"} />{isNew && <small>At least 8 characters</small>}</label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button" disabled={busy || !ready}>{busy ? "One moment…" : isNew ? "Create account" : "Sign in"}</button>
      </form>
      <button className="link" onClick={() => { setNew(!isNew); setError(""); }}>{isNew ? "I already have an account" : "I'm new here"}</button>
    </>
  );
}
