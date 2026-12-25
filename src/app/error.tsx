"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Thali } from "@/components/Thali";

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="narrow lost">
      <Link className="brand" href="/">Twiggy</Link>
      <Thali items={[]} />
      <h1>The kitchen dropped something</h1>
      <p className="lead">This page could not load. Your cart is safe, and nothing was ordered.</p>
      <button className="button" onClick={() => retry()}>Try again</button>
    </main>
  );
}
