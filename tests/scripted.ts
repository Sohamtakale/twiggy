import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import type { Candidate } from "../src/agent/models";

export type Step = { call: string; args: object } | { text: string };

/** A model that follows a script. `prompts` records what it was sent. */
export function scripted(id: string, steps: Step[], prompts: string[] = []): Candidate {
  let i = 0;
  const model: LanguageModelV4 = {
    specificationVersion: "v4", provider: "test", modelId: id, supportedUrls: {},
    doGenerate: () => { throw new Error("unused"); },
    doStream: async (options) => {
      prompts.push(JSON.stringify([options.prompt, options.tools]));
      const step = steps[i++] ?? { text: "ok" };
      const body: LanguageModelV4StreamPart[] = "text" in step
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" }]
        : [{ type: "tool-call", toolCallId: `c${i}`, toolName: step.call, input: JSON.stringify(step.args) }];
      return { stream: simulateReadableStream<LanguageModelV4StreamPart>({ chunks: [
        { type: "stream-start", warnings: [] }, ...body,
        { type: "finish", finishReason: { unified: "text" in step ? "stop" : "tool-calls", raw: undefined }, usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } } },
      ] }) };
    },
  };
  return { id, model, firstTokenMs: 1000 };
}
