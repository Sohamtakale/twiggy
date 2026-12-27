"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { hostGroup } from "@/domain/group";
import type { CartView } from "@/domain/cart";
import { api, messageOf } from "@/lib/client";
import { useReady } from "@/lib/ready";

export type Group = Awaited<ReturnType<typeof hostGroup>>;

type Props = { group: Group; orders: number; onOpen: () => void; onCart: (cart: CartView) => void; onGroup: (group: Group) => void };

/** The host's side of a group order, above the cart: the link to share, and closing it. */
export function GroupPanel({ group, orders, onOpen, onCart, onGroup }: Props) {
  const [error, setError] = useState("");
  const ready = useReady();
  const report = useRef({ onCart, onGroup });
  useEffect(() => { report.current = { onCart, onGroup }; });

  // Once on load and after each order, then every few seconds while a group is open and the tab is visible.
  const open = group !== null;
  useEffect(() => {
    let live = true;
    const load = async () => {
      if (document.hidden) return;
      const r = await api<{ group: Group; cart: CartView }>("/api/group").catch(() => null);
      if (!live || !r) return;
      report.current.onGroup(r.group);
      if (r.group) report.current.onCart(r.cart);
    };
    void load();
    const timer = open ? setInterval(load, 4000) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [open, orders]);

  if (!group) return <div className="group"><button className="button quiet small" disabled={!ready} onClick={onOpen}>Order with friends</button></div>;
  async function close() {
    setError("");
    try { const r = await api<{ group: Group; cart: CartView }>("/api/group", "DELETE", {}); onGroup(r.group); onCart(r.cart); } catch (e) { setError(messageOf(e)); }
  }
  return (
    <section className="group open" aria-label="Group order">
      <h2>Invite your friends</h2>
      <p className="muted">Anyone with this link can add dishes from any restaurant. Only you can place the order.</p>
      <GroupLink id={group.id}><button className="link danger" onClick={close}>Close group</button></GroupLink>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The link, with the ways to send it. */
export function GroupLink({ id, children }: { id: string; children?: ReactNode }) {
  const [said, setSaid] = useState("");
  const link = `${location.origin}/g/${id}`;
  async function share() {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: "Join my Twiggy order", url: link }).catch(() => {});
    await navigator.clipboard.writeText(link).then(() => setSaid("Copied"), () => setSaid("Copy it by hand"));
  }
  return (
    <div className="group-link">
      <input readOnly value={link} aria-label="Group order link" onFocus={(e) => e.target.select()} />
      <div className="row">
        <button type="button" className="button small" onClick={share}>{said || "Share link"}</button>
        <a className="button quiet small" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Join my Twiggy order and pick your food: ${link}`)}`}>WhatsApp</a>
        {children}
      </div>
    </div>
  );
}
