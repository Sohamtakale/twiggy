/**
 * A chain of free models from different providers that looks like one model.
 * If one is rate limited, slow or down, the same request goes to the next.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError } from "ai";

export type Candidate = {
  id: string;
  /** Which key it uses, such as "Google key 1/3". Never the key itself. */
  key?: string;
  model: LanguageModelV4;
  /** Give up and try the next model if nothing arrives in this time. */
  firstTokenMs: number;
  providerOptions?: LanguageModelV4CallOptions["providerOptions"];
};

export type UsageRecord = { model: string; ok: boolean; error: string | null; inputTokens: number; outputTokens: number; durationMs: number };

/** Reads one key or several, separated by commas. */
export const keysIn = (value: string | undefined) => [...new Set((value ?? "").split(",").map((k) => k.trim()).filter(Boolean))];

/**
 * Ordered by quality and speed for this task. Only providers with a key are included.
 * Each model appears once per key, so a key at its limit is followed by the same model on the next key.
 */
export function defaultChain(env: NodeJS.ProcessEnv = process.env): Candidate[] {
  const chain: Candidate[] = [];
  const add = (provider: string, keys: string[], id: string, firstTokenMs: number, open: (apiKey: string) => LanguageModelV4, providerOptions?: Candidate["providerOptions"]) =>
    keys.forEach((k, i) => chain.push({ id, key: `${provider} key ${i + 1}/${keys.length}`, model: open(k), firstTokenMs, providerOptions }));

  const google = keysIn(env.GOOGLE_GENERATIVE_AI_API_KEY || env.GEMINI_API_KEY);
  for (const id of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]) add("Google", google, id, 3_000, (apiKey) => createGoogleGenerativeAI({ apiKey })(id));

  const groq = keysIn(env.GROQ_API_KEY);
  const lowEffort = { groq: { reasoningEffort: "low" } };
  add("Groq", groq, "openai/gpt-oss-120b", 3_000, (apiKey) => createGroq({ apiKey })("openai/gpt-oss-120b"), lowEffort);
  add("Groq", groq, "qwen/qwen3.8-27b", 3_000, (apiKey) => createGroq({ apiKey })("qwen/qwen3.8-27b"));
  add("Groq", groq, "openai/gpt-oss-20b", 3_000, (apiKey) => createGroq({ apiKey })("openai/gpt-oss-20b"), lowEffort);

  const nemotron = "nvidia/nemotron-3.5-super-vl:free";
  add("OpenRouter", keysIn(env.OPENROUTER_API_KEY), nemotron, 15_000,
    (apiKey) => createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey })(nemotron));

  const only = env.GENIE_MODEL; // used to compare models in the evals
  return only ? chain.filter((c) => c.id === only) : chain;
}

export class AllModelsUnavailable extends Error {
  constructor(readonly attempts: string[]) {
    super(`No model is available: ${attempts.join("; ") || "no API keys configured"}`);
  }
}

/** What is resting, and until when: a model on one key, a whole key, or a whole model. Shared by all requests in this process. */
const coolingUntil = new Map<string, number>();
export const resetCooldowns = () => coolingUntil.clear();

const onKey = (c: Candidate) => `${c.id} on ${c.key}`;
const isResting = (c: Candidate) => [onKey(c), c.key, c.id].some((name) => name !== undefined && (coolingUntil.get(name) ?? 0) > Date.now());

/** A limit belongs to one key, so the same model goes on with the next. A refused key is no use to any model. A slow or broken model is the same on every key. */
function rest(c: Candidate, error: unknown) {
  const status = APICallError.isInstance(error) ? error.statusCode : undefined;
  const refused = status === 401 || status === 403 || (status === 400 && /api.?key/i.test((error as Error).message)); // Google answers 400 to a wrong key
  coolingUntil.set(status === 429 ? onKey(c) : refused && c.key ? c.key : c.id, Date.now() + cooldownMs(error));
}

/** How long to leave a model alone after a failure. */
export function cooldownMs(error: unknown): number {
  if (!APICallError.isInstance(error)) return 30_000; // timeout or network
  const text = `${error.message} ${error.responseBody ?? ""}`;
  if (error.statusCode === 429) {
    if (/per ?day|\bRPD\b|\bTPD\b|daily/i.test(text)) return 60 * 60_000;
    // Groq and OpenRouter send a header. Google puts the delay in the body.
    const seconds = Number(error.responseHeaders?.["retry-after"] ?? /"retryDelay":\s*"(\d+)/.exec(text)?.[1]);
    return seconds > 0 ? seconds * 1000 : 60_000;
  }
  if (error.statusCode && error.statusCode < 500) return 60 * 60_000; // bad key or retired model: retrying will not help
  return 30_000;
}

const isPreamble = (p: LanguageModelV4StreamPart) => ["stream-start", "response-metadata", "ping", "raw"].includes(p.type);
/** Nobody has seen this yet, so a failure after it can still move to the next model. */
const isThinking = (p: LanguageModelV4StreamPart) => p.type.startsWith("reasoning");

/** Create one per turn: after moving to a later model it stays there until the turn ends. */
export class FailoverModel implements LanguageModelV4 {
  readonly specificationVersion = "v4" as const;
  readonly provider = "twiggy-failover";
  readonly supportedUrls = {};
  modelId = "auto";
  private start = 0;

  constructor(private readonly chain: Candidate[], private readonly onUsage: (u: UsageRecord) => void) {}

  doGenerate(): never {
    throw new Error("Genie only streams");
  }

  async doStream(options: LanguageModelV4CallOptions) {
    const attempts: string[] = [];
    for (let i = this.start; i < this.chain.length; i++) {
      const candidate = this.chain[i]!;
      if (isResting(candidate)) {
        attempts.push(`${candidate.id}: resting`);
        continue;
      }
      const began = Date.now();
      try {
        const stream = await this.open(candidate, options, began);
        this.start = i;
        this.modelId = candidate.id;
        return { stream };
      } catch (error) {
        if (options.abortSignal?.aborted) throw error; // the user left; not the model's fault
        const reason = error instanceof Error ? error.message : String(error);
        rest(candidate, error);
        const status = APICallError.isInstance(error) ? `HTTP ${error.statusCode}` : "No answer";
        console.warn(`${status} from ${candidate.id}${candidate.key ? ` on ${candidate.key}` : ""}, trying the next one`);
        attempts.push(`${candidate.id}: ${reason.slice(0, 120)}`);
        this.onUsage({ model: candidate.id, ok: false, error: reason.slice(0, 300), inputTokens: 0, outputTokens: 0, durationMs: Date.now() - began });
      }
    }
    throw new AllModelsUnavailable(attempts);
  }

  /** Starts a stream and waits for real content, so a failure can still move to the next model unseen. */
  private async open(c: Candidate, options: LanguageModelV4CallOptions, began: number): Promise<ReadableStream<LanguageModelV4StreamPart>> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new Error(`no answer in ${c.firstTokenMs} ms`)), c.firstTokenMs);
    try {
      const abortSignal = options.abortSignal ? AbortSignal.any([options.abortSignal, timeout.signal]) : timeout.signal;
      const providerOptions = { ...options.providerOptions, ...c.providerOptions };
      const reader = (await c.model.doStream({ ...options, providerOptions, abortSignal })).stream.getReader();
      const buffered: LanguageModelV4StreamPart[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) throw new Error("empty response");
        if (value.type === "error") throw value.error;
        buffered.push(value);
        if (isPreamble(value)) continue;
        clearTimeout(timer); // it is answering, so let it think
        if (!isThinking(value)) break;
      }
      const report = (part: LanguageModelV4StreamPart) => {
        if (part.type !== "finish") return;
        this.onUsage({
          model: c.id, ok: true, error: null, durationMs: Date.now() - began,
          inputTokens: part.usage.inputTokens.total ?? 0, outputTokens: part.usage.outputTokens.total ?? 0,
        });
      };
      return new ReadableStream({
        start(controller) {
          for (const part of buffered) { report(part); controller.enqueue(part); }
        },
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done) return controller.close();
          report(value);
          controller.enqueue(value);
        },
        cancel: (reason) => reader.cancel(reason),
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
