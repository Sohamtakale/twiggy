"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { byPlace, listOf } from "@/lib/cart";
import type { DishCard, Preview } from "@/agent/types";
import { hush, listen, speak } from "@/lib/voice";
import { LampArt } from "./Lamp";

/** What one turn of the chat came to, for reading out. */
export type Turn = { reply: string; preview: Preview | null; dishes: DishCard[]; placed: boolean; plan: boolean; error: string };
type Phase = "listening" | "thinking" | "speaking" | "muted" | "waiting";
const SAYS: Record<Phase, string> = { listening: "Listening", thinking: "Genie is thinking", speaking: "Tap the lamp to interrupt", muted: "You are muted", waiting: "Tap the lamp to talk" };
const QUIET_ROUNDS = 3; // then the microphone rests until a tap

/**
 * A phone call with Genie. Every sentence is an ordinary chat message, so the same rules decide what a "yes" can do.
 * The microphone is closed while Genie speaks: it must never hear its own voice and answer itself.
 */
export function Call({ onSay, onEnd }: { onSay: (text: string) => Promise<Turn | null>; onEnd: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [phase, setPhase] = useState<Phase>("speaking");
  const [heard, setHeard] = useState("");
  const [said, setSaid] = useState("Hi, Genie here! What are you in the mood for?");
  const [turn, setTurn] = useState<Turn | null>(null);
  const [problem, setProblem] = useState("");
  const [seconds, setSeconds] = useState(0);
  /** Goes up whenever the call moves on, so a late answer from the microphone or the voice is ignored. */
  const step = useRef(0);
  const stopMic = useRef<(() => void) | null>(null);
  const quiet = useRef(0);
  const muted = useRef(false);
  const say = useRef(onSay); // a call outlives many renders, and only the newest one knows the conversation
  useEffect(() => { say.current = onSay; }, [onSay]);

  function next(): () => boolean {
    const mine = ++step.current;
    stopMic.current?.(); stopMic.current = null;
    hush();
    return () => mine === step.current;
  }
  function hear() {
    const current = next();
    if (muted.current) return setPhase("muted");
    setPhase("listening"); setHeard(""); setProblem("");
    let failed = false;
    try {
      stopMic.current = listen({
        text: (t) => { if (current()) setHeard(t); },
        error: (message) => { if (current()) { failed = true; setProblem(message); } },
        done: (text) => {
          if (!current()) return;
          if (text) { quiet.current = 0; return void answer(text); }
          if (failed || ++quiet.current >= QUIET_ROUNDS) { next(); quiet.current = 0; return setPhase("waiting"); }
          setTimeout(() => { if (current()) hear(); }, 250);
        },
      });
    } catch { setProblem("The microphone could not start. Tap the lamp to try again."); setPhase("waiting"); }
  }
  function tell(text: string) {
    const current = next();
    setSaid(text); setPhase("speaking");
    speak(text, () => setTimeout(() => { if (current()) hear(); }, 350)); // lets the room go quiet first
  }
  async function answer(text: string) {
    const current = next();
    setHeard(text); setPhase("thinking"); setTurn(null);
    const result = await say.current(text);
    if (!current()) return;
    if (!result) return hear();
    setTurn(result);
    const names = result.dishes.slice(0, 3).filter((d) => !result.reply.includes(d.name)).map((d) => `${d.name} for ₹${d.price}`);
    tell([result.error || result.reply, result.preview || !names.length ? "" : `There's ${names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]}. Which one would you like?`].filter(Boolean).join(" ") || "Sorry, could you say that again?");
  }
  function mute() {
    muted.current = !muted.current;
    if (!muted.current) return hear();
    if (phase === "listening" || phase === "waiting") { next(); setPhase("muted"); }
  }

  const start = useEffectEvent(() => tell(said));
  const stop = useEffectEvent(() => { next(); });
  useEffect(() => {
    const d = box.current!;
    if (!d.open) d.showModal();
    start();
    const clock = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => { clearInterval(clock); stop(); d.close(); };
  }, []);

  const isMuted = phase === "muted" || muted.current;
  return (
    <dialog className={`call ${phase}`} ref={box} aria-label="Call with Genie" onCancel={(e) => { e.preventDefault(); onEnd(); }}>
      <p className="call-clock">Genie <span>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span></p>
      <button className="call-lamp" onClick={hear} disabled={phase === "thinking" || phase === "listening"} aria-label={phase === "speaking" ? "Interrupt Genie" : "Talk to Genie"}><LampArt /></button>
      <p className="call-phase" role="status">{SAYS[phase]}</p>
      <div className="call-words">
        <p className="call-heard">{heard || "\u00a0"}</p>
        <p className="call-said" aria-live="polite">{phase === "thinking" ? "…" : said}</p>
        {problem && <p className="call-problem" role="alert">{problem}</p>}
        {turn?.preview && !turn.placed && <div className="call-bill"><b>{listOf(byPlace(turn.preview).map((r) => r.name))}</b>{turn.preview.items.map((i) => <span key={i.dish_id}>{i.quantity} × {i.name}</span>)}<strong>₹{turn.preview.total}</strong><small>Say "yes" to order, or tell Genie what to change.</small></div>}
        {turn?.plan && <small>Hang up to see the plan and use it.</small>}
      </div>
      <div className="call-keys">
        <button className="call-key" onClick={mute} aria-pressed={isMuted}>{isMuted ? "Unmute" : "Mute"}</button>
        <button className="call-key end" onClick={onEnd}>Hang up</button>
      </div>
    </dialog>
  );
}
