import { beforeEach, describe, expect, it } from "vitest";
import { forgetVoice, joinWav, sayAloud } from "../src/agent/voice";
import { pieces, spoken } from "../src/lib/speech-text";
import { bestVoice } from "../src/lib/voice";

describe("speaking", () => {
  it("says prices and sizes the way people do", () => {
    expect(spoken("Total ₹1,250 for Idli Sambar (Combo).")).toBe("Total 1250 rupees for Idli Sambar, combo.");
  });
  it("keeps a normal reply whole and splits only long ones", () => {
    expect(pieces("Hi! That is 343 rupees. Shall I place this order?")).toHaveLength(1);
    const long = Array.from({ length: 12 }, () => "This is one sentence about a dish.").join(" ");
    expect(pieces(long).length).toBeGreaterThan(1);
    expect(pieces(long).join(" ")).toBe(long);
  });
  it("prefers a natural voice", () => {
    const v = (name: string, lang = "en-IN") => ({ name, lang });
    expect(bestVoice([v("Microsoft Ravi"), v("Microsoft Heera"), v("Microsoft Neerja Online (Natural)")], "en-IN")?.name).toContain("Neerja");
    expect(bestVoice([v("Google US English", "en-US")], "en-IN")).toBeUndefined();
  });
});

describe("the natural voice", () => {
  beforeEach(forgetVoice);
  const wav = new Uint8Array([1]);
  it("joins pieces into one clip that says its true length", () => {
    const clip = (n: number) => { const b = Buffer.alloc(44 + n, n); b.write("RIFF", 0); b.writeUInt32LE(0xffffffff, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.write("data", 36); b.writeUInt32LE(0xffffffff, 40); return new Uint8Array(b); };
    const all = Buffer.from(joinWav([clip(100), clip(60)]));
    expect(all.length).toBe(44 + 160);
    expect([all.readUInt32LE(4), all.readUInt32LE(40), all[44], all[144]]).toEqual([36 + 160, 160, 100, 60]);
  });
  it("keeps a line it has said", async () => {
    let calls = 0;
    const make = async () => { calls++; return wav; };
    const a = [{ key: "a", make }];
    await sayAloud("Hi", a); await sayAloud("Hi", a);
    expect(calls).toBe(1);
  });
  it("tries the next key, rests a failed one, and then leaves it to the browser", async () => {
    const used: string[] = [];
    const from = (...keys: string[]) => keys.map((key) => ({ key, make: async () => { used.push(key); if (key === "a") throw new Error("limit"); return wav; } }));
    expect(await sayAloud("one", from("a", "b"))).toBe(wav);
    expect(await sayAloud("two", from("a", "b"))).toBe(wav);
    expect(used).toEqual(["a", "b", "b"]);
    expect(await sayAloud("three", from("a"))).toBeNull();
    expect(await sayAloud("four", from())).toBeNull();
  });
});
