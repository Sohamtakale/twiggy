import type { Metadata } from "next";
import Link from "next/link";
import { Photo } from "@/components/Photo";
import credits from "@/lib/photo-credits.json";

export const metadata: Metadata = { title: "Photo credits, Twiggy" };

export default function Credits() {
  return (
    <main className="narrow">
      <Link className="brand" href="/">Twiggy</Link>
      <h1>Photo credits</h1>
      <p className="lead">Photos show the kind of dish, not a restaurant's own plate. They come from Wikimedia Commons, cropped and resized, under the licences below.</p>
      <ul className="panel credits">{credits.map((c) => (
        <li key={c.dish}><Photo name={c.dish} small /><span><b>{c.dish}</b><small><a href={c.page}>{c.author || "Wikimedia Commons"}</a>, {c.licenseUrl ? <a href={c.licenseUrl}>{c.license}</a> : c.license}</small></span></li>))}</ul>
    </main>
  );
}
