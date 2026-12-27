"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, messageOf } from "@/lib/client";
import { GroupLink, type Group } from "./GroupPanel";
import { GuestRows, type Guest } from "./GuestRows";

const blank = (): Guest => ({ name: "", diet: "nonveg", allergens: [] });

/** "Order with friends": create the group, then share its link. Nothing is chosen or ordered here. */
export function GroupDialog({ me, group, onGroup, onMenus, onClose }: { me: Guest; group: Group; onGroup: (g: Group) => void; onMenus: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [people, setPeople] = useState<Guest[]>([{ ...me, name: "You" }, blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const named = people.slice(1).map((p) => ({ ...p, name: p.name.trim() })).filter((p) => p.name);
    try { onGroup((await api<{ group: Group }>("/api/group", "POST", { people: named })).group); } catch (err) { setError(messageOf(err)); } finally { setBusy(false); }
  }

  return (
    <dialog className="party" ref={box} aria-labelledby="group-title" onClose={() => { if (!box.current?.open) onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      <div className="party-card">
        <div className="party-top"><h2 id="group-title">{group ? "Your group is ready" : "Create a group"}</h2><button className="link" onClick={() => box.current?.close()}>Close</button></div>
        {group ? <>
          <p>Send this link to your friends. Anyone who opens it can see every menu and add what they want to the same cart. They don&apos;t need an account.</p>
          <GroupLink id={group.id} />
          {group.members.length > 0 && <p className="muted">Waiting for {group.members.map((m) => m.name).join(", ")}. Others with the link can join too.</p>}
          <p className="muted">The link works for 3 hours. Only you can place the order, and you see one bill with everyone&apos;s share.</p>
          <button className="button" onClick={onMenus}>Pick my own food</button>
        </> : <form className="party-form" onSubmit={create}>
          <p>Add the friends you know are coming, or leave the names empty. Either way you get one link to share, and everyone picks their own food from any restaurant.</p>
          <GuestRows people={people} min={1} onChange={setPeople} anyDiet="They'll choose" />
          <button type="button" className="button quiet small" disabled={people.length >= 15} onClick={() => setPeople([...people, blank()])}>Add a person</button>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button" disabled={busy}>{busy ? "Creating the group…" : "Create group and get the link"}</button>
        </form>}
      </div>
    </dialog>
  );
}
