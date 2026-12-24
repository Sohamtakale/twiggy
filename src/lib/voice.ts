"use client";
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

export const hush = () => { if (typeof window !== "undefined") window.speechSynthesis?.cancel(); };

export function speak(text: string) {
  if (!text || !window.speechSynthesis) return;
  hush();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-IN";
  window.speechSynthesis.speak(u);
}
