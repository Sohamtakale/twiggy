"use client";
import { leaveIfSignedOut, seatHeader } from "./client";

/** Sends one message to Genie and hands over each event of the reply as it arrives. */
export async function streamTurn(path: string, body: unknown, onEvent: (e: any) => void): Promise<void> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...seatHeader(path) }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    const refusal = (await res.json().catch(() => null))?.error;
    leaveIfSignedOut(res.status, refusal?.code, path);
    throw new Error(refusal?.message);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) {
      if (!part.startsWith("data: ")) continue;
      const e = JSON.parse(part.slice(6));
      if (e.type === "error") throw new Error(e.message);
      onEvent(e);
    }
  }
}
