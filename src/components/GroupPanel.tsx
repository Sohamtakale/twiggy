"use client";
import { useEffect, useRef, useState } from "react";
import type { hostGroup } from "@/domain/group";
import type { CartView } from "@/domain/cart";
import { api, messageOf } from "@/lib/client";

export type Group = Awaited<ReturnType<typeof hostGroup>>;

/** The host's side of a group order: the link, and who added what. */
export function GroupPanel({ hasItems, orders, onCart, onGroup }: { hasItems: boolean; orders: number; onCart: (cart: CartView) => void; onGroup: (group: Group) => void }) {
  const [group, setGroup] = useState<Group>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const link = group ? `${location.origin}/g/${group.id}` : "";
  const report = useRef(onCart);
  const tell = useRef(onGroup);
  useEffect(() => { tell.current = onGroup; });
  useEffect(() => { tell.current(group); }, [group]);
  useEffect(() => { report.current = onCart; });

  // Once on load and after each order, then every few seconds while a group is open and the tab is visible.
  const open = group !== null;
  useEffect(() => {
    let live = true;
    const load = async () => {
      if (document.hidden) return;
      const r = await api<{ group: Group; cart: CartView }>("/api/group").catch(() => null);
      if (!live || !r) return;
      setGroup(r.group);
      if (r.group) report.current(r.cart);
    };
    void load();
    const timer = open ? setInterval(load, 4000) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [open, orders]);

  async function change(method: "POST" | "DELETE") {
    setError(""); setCopied(false);
    try { setGroup((await api<{ group: Group }>("/api/group", method, {})).group); } catch (e) { setError(messageOf(e)); }
  }
  async function share() {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: "Join my Twiggy order", url: link }).catch(() => {});
    await navigator.clipboard.writeText(link).then(() => setCopied(true), () => setError("Copy the link above by hand."));
  }

  if (!group) return hasItems ? <div className="group"><button className="link" onClick={() => change("POST")}>Order with friends</button>{error && <p className="error" role="alert">{error}</p>}</div> : null;
  return (
    <section className="group" aria-label="Group order">
      <h3>Ordering with friends</h3>
      <p className="muted">Anyone with this link can add dishes for 3 hours. Only you can place the order.</p>
      <input readOnly value={link} aria-label="Group order link" onFocus={(e) => e.target.select()} />
      <div className="row"><button className="button small" onClick={share}>{copied ? "Copied" : "Share link"}</button><button className="link danger" onClick={() => change("DELETE")}>Close group</button></div>
      {group.members.length > 0 && <ul className="people">{group.members.map((m, i) => (
        <li key={i}><b>{m.name}</b> {m.items.length ? m.items.map((x) => `${x.quantity} × ${x.name}`).join(", ") : "is choosing"}{m.share > 0 && <b className="share">₹{m.share}</b>}</li>))}
        <li><b>You</b> everything else<b className="share">₹{group.hostShare}</b></li></ul>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
