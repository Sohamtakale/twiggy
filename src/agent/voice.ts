/** Genie's natural voice. The browser's own voice takes over when this has no key, is slow or reaches its limit. */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, generateSpeech } from "ai";
import { pieces } from "../lib/speech-text";
import { cooldownMs, keysIn } from "./models";

const STYLE = "A warm, cheerful young woman from India on a phone call with a friend. Natural Indian English accent, relaxed and conversational, " +
  "at an easy everyday pace with a smile. Says Hindi and Hinglish words the Indian way. Never sounds like someone reading aloud.";
export const MAX_SPOKEN = 600;

/** One way to make speech, with one key. */
type Speaker = { key: string; make: (text: string, signal: AbortSignal) => Promise<Uint8Array> };

const gemini = (apiKey: string): Speaker => ({ key: `Google ${apiKey}`, make: async (text, abortSignal) =>
  (await generateSpeech({ model: createGoogleGenerativeAI({ apiKey }).speech("gemini-3.8-flash-lite-tts"), text, voice: "Kore", instructions: STYLE, maxRetries: 0, abortSignal })).audio.uint8Array });

/** Orpheus takes 200 characters at a time. Without style directions it sounds most like a conversation. */
const ORPHEUS = "canopylabs/orpheus-v1-english";
const orpheus = (apiKey: string): Speaker => ({ key: `Groq ${apiKey}`, make: async (text, signal) => {
  const url = "https://api.groq.com/openai/v1/audio/speech";
  const parts = pieces(text.replace(/[[\]]/g, ""), 195).flatMap((p) => p.match(/.{1,195}(?:\s|$)|.{1,195}/g) ?? []);
  return joinWav(await Promise.all(parts.map(async (input) => {
    const body = { model: ORPHEUS, voice: process.env.GENIE_VOICE || "hannah", input: input.trim(), response_format: "wav" };
    const res = await fetch(url, { method: "POST", signal, headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new APICallError({ message: `speech ${res.status}`, url, requestBodyValues: body, statusCode: res.status, responseHeaders: Object.fromEntries(res.headers), responseBody: await res.text() });
    return new Uint8Array(await res.arrayBuffer());
  })));
} });

/** Puts WAV clips of the same format end to end, with a header that states the true length. */
export function joinWav(clips: Uint8Array[]): Uint8Array {
  const start = (b: Buffer) => { const at = b.indexOf("data", 12, "latin1"); if (at < 0) throw new Error("not a WAV clip"); return at + 8; };
  const all = clips.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength));
  const sound = Buffer.concat(all.map((b) => b.subarray(start(b))));
  const head = Buffer.from(all[0]!.subarray(0, start(all[0]!)));
  head.writeUInt32LE(head.length - 8 + sound.length, 4);
  head.writeUInt32LE(sound.length, head.length - 4);
  return new Uint8Array(Buffer.concat([head, sound]));
}

const speakers = (env: NodeJS.ProcessEnv = process.env) => [...keysIn(env.GOOGLE_GENERATIVE_AI_API_KEY || env.GEMINI_API_KEY).map(gemini), ...keysIn(env.GROQ_API_KEY).map(orpheus)];
export const hasVoice = () => speakers().length > 0;

const restingUntil = new Map<string, number>();
/** Lines said often, such as the greeting, are kept so they cost nothing the next time. */
const said = new Map<string, Uint8Array>();
export const forgetVoice = () => { restingUntil.clear(); said.clear(); };

/** A WAV file, or null when the browser should speak instead. */
export async function sayAloud(text: string, using: Speaker[] = speakers()): Promise<Uint8Array | null> {
  const kept = said.get(text);
  if (kept) return kept;
  for (const { key, make } of using) {
    if ((restingUntil.get(key) ?? 0) > Date.now()) continue;
    try {
      const audio = await make(text, AbortSignal.timeout(8_000));
      if (said.size >= 40) said.delete(said.keys().next().value!);
      said.set(text, audio);
      return audio;
    } catch (error) {
      restingUntil.set(key, Date.now() + cooldownMs(error));
      console.warn(`${key.split(" ")[0]} voice failed: ${error instanceof Error ? error.message.slice(0, 160) : "unknown"}`);
    }
  }
  return null;
}
