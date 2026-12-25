"use client";
import { pieces, spoken } from "./speech-text";
/** Speech in and out, using what the browser provides. Nothing to install, no keys. */
type Heard = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type Recognizer = {
  lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: Heard) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
};
type VoiceWindow = { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
const recognizerClass = () => { const w = window as unknown as VoiceWindow; return w.SpeechRecognition ?? w.webkitSpeechRecognition; };

export const canListen = () => typeof window !== "undefined" && Boolean(recognizerClass());

/** Listens for one sentence. `onText` gets words as they are heard, `onDone` the final sentence or "". */
export function listen(on: { text: (t: string) => void; done: (t: string) => void; error: (message: string) => void }): () => void {
  const r = new (recognizerClass()!)();
  r.lang = "en-IN"; // also writes Hinglish in English letters, which the safety rules read
  r.interimResults = true;
  let final = "";
  r.onresult = (e) => {
    const all = Array.from(e.results);
    final = all.filter((x) => x.isFinal).map((x) => x[0]!.transcript).join(" ").trim();
    on.text(all.map((x) => x[0]!.transcript).join(" ").trim());
  };
  r.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") on.error("The microphone is blocked. Allow it in your browser's site settings, or type instead.");
    else if (e.error !== "aborted" && e.error !== "no-speech") on.error("I couldn't hear that. Please try again or type instead.");
  };
  r.onend = () => on.done(final);
  r.start();
  return () => r.stop();
}

let speech = 0; // goes up when speech is stopped or replaced, so the old one cannot report that it finished
let natural = false;
let naturalRestsUntil = 0;
let player: HTMLAudioElement | null = null;
let stopFetch: AbortController | null = null;

/** Turned on when the server has a natural voice. */
export const setNaturalVoice = (on: boolean) => { natural = on; };

export function hush() {
  speech++;
  if (typeof window === "undefined") return;
  stopFetch?.abort(); stopFetch = null;
  if (player) { player.pause(); URL.revokeObjectURL(player.src); player = null; }
  const s = window.speechSynthesis;
  if (s?.speaking || s?.pending) s.cancel(); // cancelling when silent clips the start of the next sentence in Chrome
}

/** The most natural voice this device has for the language. */
export function bestVoice<V extends { name: string; lang: string }>(voices: V[], lang: string): V | undefined {
  const score = (v: V) => (/natural|neural|premium|enhanced/i.test(v.name) ? 4 : /google|siri|online/i.test(v.name) ? 3 : 0) + (/neerja|heera|veena|swara|female/i.test(v.name) ? 1 : 0);
  return voices.filter((v) => v.lang.replace("_", "-") === lang).sort((a, b) => score(b) - score(a))[0];
}

/** Reads text aloud, then calls `onDone` once, unless something else was said or `hush` was called first. */
export function speak(text: string, onDone?: () => void) {
  hush();
  const mine = speech;
  const words = spoken(text);
  const finish = () => { if (mine === speech) { hush(); onDone?.(); } };
  if (!words) return finish();
  if (!natural || Date.now() < naturalRestsUntil) return browserSpeak(words, finish, Boolean(onDone));
  void naturalSpeak(words, () => mine === speech, finish).catch(() => {
    if (mine !== speech) return;
    naturalRestsUntil = Date.now() + 60_000; // one voice for a while is better than two taking turns
    browserSpeak(words, finish, Boolean(onDone));
  });
}

async function naturalSpeak(words: string, current: () => boolean, finish: () => void) {
  stopFetch = new AbortController();
  const res = await fetch("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: words.slice(0, 600) }), signal: AbortSignal.any([stopFetch.signal, AbortSignal.timeout(9_000)]) });
  if (res.status !== 200) throw new Error("no natural voice");
  const sound = await res.blob();
  if (!current()) return;
  player = new Audio(URL.createObjectURL(sound));
  player.onended = finish;
  player.onerror = finish;
  await player.play();
}

function browserSpeak(words: string, finish: () => void, watch: boolean) {
  if (!window.speechSynthesis) return finish();
  const lang = /[\u0900-\u097f]/.test(words) ? "hi-IN" : "en-IN";
  const voice = bestVoice(window.speechSynthesis.getVoices(), lang);
  const parts = pieces(words);
  parts.forEach((part, i) => {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = lang;
    if (voice) u.voice = voice;
    if (i === parts.length - 1) { u.onend = finish; u.onerror = finish; }
    window.speechSynthesis.speak(u);
  });
  // Some browsers never report the end. This is far longer than the speech takes, and it stops the voice first.
  if (watch) setTimeout(finish, 5000 + words.length * 130);
}
