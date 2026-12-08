import type { ProviderId, Capabilities } from "./registry";
export type State =
  "queued" | "streaming" | "complete" | "cancelled" | "failed";
export type ChatEvent =
  | { type: "sources"; sources: {url:string;title:string}[] }
  | { type: "delta"; text: string }
  | { type: "complete"; reason: string }
  | { type: "error"; code: string };
export type WireMessage = { role: "user" | "assistant"; content: string; images?: string[] };
export type ModelConfig = { modelId: string; capabilities?: Capabilities; temperature: number; topP: number; maxTokens: number };
export type Profile = {
  models?: ModelConfig[];
  id: string;
  name: string;
  adapter: "openai-compatible" | "gemini" | "anthropic";
  provider?: ProviderId;
  capabilities?: Capabilities;
  baseUrl: string;
  modelId: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  revision: number;
  hasKey: boolean;
};
export type Message = {
  images?: string[];
  sources?: {url:string;title:string}[];
  attachmentNames?: string[];
  features?: {think?:boolean;search?:boolean};
  id: string;
  role: "user" | "assistant";
  text: string;
  state: State;
  error?: string;
  profileId?: string;
  model?: string;
  context?: WireMessage[];
  provenance?: {
    provider: ProviderId | "ollama";
    profileId: string;
    profileName: string;
    baseUrl: string;
    modelId: string;
    revision: number;
  };
};
export const errors: Record<string, string> = {
  offline: "Network unavailable. Reconnect before sending to a cloud provider.",
  upload_failed: "Upload failed. Your draft and attachments were kept. Check the connection and retry explicitly.",
  invalid_attachment: "Invalid attachment. Use a valid PNG, JPEG, WebP or UTF-8 text file.",
  attachment_limit: "Attachment limit exceeded. Keep at most two images and 3 MB of image data across this conversation, or start a new chat.",
  unsupported_attachment: "This profile does not support these images. Choose a verified vision profile or start a text-only chat.",
  unsupported_reasoning: "Think requires a configured OpenAI reasoning effort for this model.",
  unsupported_search: "Search requires an OpenRouter profile with web search enabled.",
  local_memory: "The local runtime reported insufficient memory. Close other apps or try a smaller model; partial output was kept. No cloud fallback.",
  local_unavailable: "Local runtime unavailable. Start the companion and check Ollama, then retry. No cloud fallback.",
  unsupported_model: "This model is not configured for streaming text.",
  discovery_unavailable:
    "Model discovery is unavailable or incomplete. You can save an exact manual model ID; generation is not yet verified.",
  blocked: "The provider blocked this response.",
  overloaded: "The provider is overloaded. Retry later.",
  invalid_parameters:
    "The provider rejected the model parameters. Review its capability settings.",
  unauthenticated: "Sign in to continue.",
  invalid_credentials: "The provider rejected this credential.",
  permission: "This credential lacks permission.",
  rate_limited: "Provider rate limit reached. Wait before retrying.",
  timeout: "The request timed out. Partial output was kept.",
  disconnected: "Connection ended early. Partial output was kept.",
  malformed_stream:
    "The provider returned an invalid stream. Partial output was kept.",
  cancelled: "Stopped. Partial output was kept.",
  missing_model: "The selected model was not found.",
  missing_key: "Save a credential for this profile.",
  stale_profile: "Profile changed. Refresh and select it again.",
  busy: "Another request is active. Wait or stop it first.",
  duplicate: "This request was already submitted.",
  invalid_request: "Check the request fields.",
  disallowed_endpoint: "This endpoint is not allowed.",
  provider_error: "The provider could not complete this request.",
  not_found: "Profile not found.",
  vault_unavailable: "Server credential storage is unavailable.",
};
export class ChatError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
export function applyEvent(m: Message, e: ChatEvent): Message {
  if (["complete", "failed", "cancelled"].includes(m.state)) return m;
  if(e.type === "sources") return {...m,sources:[...(m.sources??[]),...e.sources].filter((x,i,a)=>a.findIndex(y=>y.url===x.url)===i).slice(0,30)};
  return e.type === "delta"
    ? { ...m, text: m.text + e.text, state: "streaming" }
    : e.type === "complete"
      ? { ...m, state: "complete" }
      : {
          ...m,
          state: e.code === "cancelled" ? "cancelled" : "failed",
          error: e.code,
        };
}
export async function* sse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  const stop = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw new ChatError("cancelled");
      const { value, done } = await reader.read();
      if (signal.aborted) throw new ChatError("cancelled");
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 262144) throw new ChatError("malformed_stream");
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data) yield data;
      }
    }
  } finally {
    signal.removeEventListener("abort", stop);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
