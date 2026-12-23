"use client";
import { useEffect, useState } from "react";
import { api, messageOf } from "@/lib/client";

type Token = { id: string; label: string; createdAt: string };

export function TokenPanel({ endpoint }: { endpoint: string }) {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const load = () => api<{ tokens: Token[] }>("/api/tokens").then((r) => setTokens(r.tokens)).catch((e) => setError(messageOf(e)));
  useEffect(() => { void load(); }, []);
  const config = JSON.stringify({ mcpServers: { twiggy: { url: endpoint, headers: { Authorization: `Bearer ${fresh}` } } } }, null, 2);
  async function create() {
    setError(""); setCopied(false);
    try { setFresh((await api<{ token: string }>("/api/tokens", "POST", { label: "AI assistant" })).token); await load(); } catch (e) { setError(messageOf(e)); }
  }
  return (
    <section className="panel">
      <h2>Order from your own AI assistant</h2>
      <p>Create a key and paste the setup into Cursor or another MCP client. The assistant gets your diet and allergy rules, and cannot change them.</p>
      {fresh ? (
        <>
          <pre tabIndex={0}>{config}</pre>
          <div className="row"><button className="button" onClick={async () => { await navigator.clipboard.writeText(config); setCopied(true); }}>{copied ? "Copied" : "Copy setup"}</button><span className="muted">This key is shown only once.</span></div>
        </>
      ) : <button className="button quiet" onClick={create}>Create a key</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {tokens && tokens.length > 0 && <ul className="list">{tokens.map((t) => (
        <li key={t.id}><span>{t.label}<small>Created {new Date(t.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</small></span>
          <button className="link danger" onClick={async () => { await api(`/api/tokens/${t.id}`, "DELETE").catch((e) => setError(messageOf(e))); setFresh(""); await load(); }}>Revoke</button></li>))}</ul>}
    </section>
  );
}
