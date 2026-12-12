import { LLM_TIMEOUT_MS, PROBE_TIMEOUT_MS } from "../core/constants.ts";
import { ProviderError, TruncationError, type CompleteOpts, type Provider } from "./types.ts";

export interface OpenAICompatConfig {
  baseUrl?: string;
  apiKeyEnv?: string;
  extraBody?: Record<string, unknown>;
}
/**
 * The readable reason in a failed response: an OpenAI-style `{"error":{"message":…}}` body's message,
 * a plain `{"error":"…"}` string, else the body as text, else the status text when the body is empty.
 */
export function errorReason(body: string, statusText = ""): string {
  try {
    const err = (JSON.parse(body) as { error?: unknown } | null)?.error;
    const msg = typeof err === "string" ? err : (err as { message?: unknown } | null)?.message;
    if (typeof msg === "string" && msg.trim()) return msg;
  } catch {
    // not JSON: the body is the reason
  }
  return body.trim() || statusText;
}

/** A chat call the server answered with a non-2xx status; `reason` is the server's own message. */
export class ChatHttpError extends ProviderError {
  constructor(
    readonly status: number,
    readonly reason: string,
    provider: string,
  ) {
    super(status === 400 || status === 404 ? "model-refused" : "provider-error", `${provider} chat failed (${status}): ${reason}`);
  }
}

/** Any OpenAI-compatible chat-completions server: OpenAI itself, oMLX, vLLM, LM Studio, a gateway. */
export const OPENAI_DEFAULTS = { baseUrl: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY", model: "gpt-4o" };

export function openaiCompatProvider(name: "openai-compat" = "openai-compat", cfg: OpenAICompatConfig = {}): Provider {
  const baseUrl = cfg.baseUrl?.replace(/\/$/, "");
  const keyEnv = cfg.apiKeyEnv;
  const key = keyEnv ? process.env[keyEnv] : undefined;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  return {
    name,
    async available() {
      if (!baseUrl) return false;
      if (keyEnv && !key) return false; // a configured key env var that is unset means "not available"
      try {
        const r = await fetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        return r.ok;
      } catch {
        return false;
      }
    },
    async complete(modelId, prompt, opts: CompleteOpts = {}) {
      if (!baseUrl) throw new Error(`${name}: no baseUrl configured`);
      const body: Record<string, unknown> = { model: modelId, messages: [{ role: "user", content: prompt }], stream: false, ...(cfg.extraBody ?? {}) };
      if (opts.json) body.response_format = { type: "json_object" };
      else if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort; // mutually exclusive with response_format
      if (opts.maxTokens) body.max_tokens = opts.maxTokens;
      let r: Response;
      try {
        r = await fetch(`${baseUrl}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(opts.timeoutMs ?? LLM_TIMEOUT_MS) });
      } catch (e) {
        if (e instanceof Error && e.name === "TimeoutError") throw e;
        throw new ProviderError("provider-unavailable", e instanceof Error ? e.message : String(e));
      }
      if (!r.ok) throw new ChatHttpError(r.status, errorReason(await r.text(), r.statusText), name);
      const j = (await r.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
      const c = j.choices?.[0];
      if (c?.finish_reason === "length") throw new TruncationError();
      return c?.message?.content ?? "";
    },
  };
}
