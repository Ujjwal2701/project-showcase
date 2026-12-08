import {groqReasoning,multimodalPayload,sourceLinks,type Features} from "../shared/multimodal.ts";
import { capabilities, providerOf, registry } from "../shared/registry.ts";
import {
  ChatError,
  sse,
  type ChatEvent,
  type Profile,
  type WireMessage,
} from "../shared/chat.ts";
import { endpoint } from "./core.ts";
export type AdapterInput = {
  profile: Profile;
  credential: string;
  messages: WireMessage[];
  signal: AbortSignal;
  approvedBases?: string[];
  features?: Features;
};
export interface ProviderAdapter {
  stream(input: AdapterInput): AsyncGenerator<ChatEvent>;
}
export function httpError(status: number) {
  return status === 400
    ? "invalid_parameters"
    : status === 529 || status === 503
      ? "overloaded"
      : status === 401
        ? "invalid_credentials"
        : status === 403
          ? "permission"
          : status === 429
            ? "rate_limited"
            : status === 404
              ? "missing_model"
              : "provider_error";
}
export function openAICompatible(
  fetcher: typeof fetch = fetch,
): ProviderAdapter {
  return {
    async *stream({
      profile,
      credential,
      messages,
      signal,
      approvedBases = [],
      features = {},
    }) {
      let response: Response;
      try {
        response = await fetcher(
          endpoint(profile.baseUrl, approvedBases) + "/chat/completions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + credential,
            },
            body: JSON.stringify({
              model: profile.modelId,
              ...multimodalPayload(profile,messages,features),
              stream: !(groqReasoning(profile)&&features.search),
              ...parameters(profile),
            }),
            signal,
            redirect: "manual",
          },
        );
      } catch (e) {
        if (e instanceof ChatError) throw e;
        throw new ChatError(signal.aborted ? "cancelled" : "disconnected");
      }
      if (!response.ok) {
        throw new ChatError(await responseError(response));
      }
      if(groqReasoning(profile)&&features.search){
        // Groq documents browser search with a buffered response. Cancellation still aborts fetch/body.
        if(!response.body)throw new ChatError('disconnected');
        const reader=response.body.getReader();let raw='',bytes=0;const decoder=new TextDecoder();
        try{while(true){const {done,value}=await reader.read();if(signal.aborted)throw new ChatError('cancelled');if(done)break;bytes+=value.length;if(bytes>4000000)throw new ChatError('malformed_stream');raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}finally{await reader.cancel();}
        let data:any;try{data=JSON.parse(raw);}catch{throw new ChatError('malformed_stream');}
        const c=data?.choices?.[0];if(typeof c?.message?.content!=='string'||!['stop','length'].includes(c.finish_reason))throw new ChatError('malformed_stream');
        const links=sourceLinks(c.message.annotations);
        // Only actual provider-returned HTTP links; never invent URLs from citation markers.
        for(const match of c.message.content.matchAll(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)]+)\)/g))links.push(...sourceLinks([{type:'url_citation',url_citation:{title:match[1],url:match[2]}}]));
        if(links.length)yield {type:'sources',sources:links.slice(0,30)};
        yield {type:'delta',text:c.message.content};yield {type:'complete',reason:c.finish_reason};return;
      }
      if (
        !response.body ||
        !response.headers.get("Content-Type")?.includes("text/event-stream")
      ) {
        await response.body?.cancel();
        throw new ChatError("malformed_stream");
      }
      let finish: string | null = null,
        total = 0;
      for await (const data of sse(response.body, signal)) {
        if (data === "[DONE]") {
          if (!finish) throw new ChatError("malformed_stream");
          yield { type: "complete", reason: finish };
          return;
        }
        let v: any;
        try {
          v = JSON.parse(data);
        } catch {
          throw new ChatError("malformed_stream");
        }
        if (v.error) throw new ChatError(eventError(v.error));
        if (!Array.isArray(v.choices)) throw new ChatError("malformed_stream");
        if (!v.choices.length) continue;
        const c = v.choices.find((x: any) => x.index === 0);
        if (!c || !c.delta || typeof c.delta !== "object" || c.delta.tool_calls)
          throw new ChatError("malformed_stream");
        const links=sourceLinks(c.delta.annotations??c.message?.annotations);
        if(links.length)yield {type:"sources",sources:links};
        if (c.delta.content != null) {
          if (typeof c.delta.content !== "string" || finish)
            throw new ChatError("malformed_stream");
          total += c.delta.content.length;
          if (total > 2000000) throw new ChatError("malformed_stream");
          if (c.delta.content) yield { type: "delta", text: c.delta.content };
        }
        if (c.finish_reason != null) {
          if (!["stop", "length", "content_filter"].includes(c.finish_reason))
            throw new ChatError("malformed_stream");
          finish = c.finish_reason;
        }
      }
      throw new ChatError("disconnected");
    },
  };
}

export function parameters(profile: Profile): Record<string, number> {
  const c = capabilities(profile);
  if (!c.text || !c.stream) throw new ChatError("unsupported_model");
  const p: Record<string, number> = {};
  if (c.temperature) p.temperature = profile.temperature;
  if (c.topP) p.top_p = profile.topP;
  if (c.outputLimit !== "none") p[c.outputLimit] = profile.maxTokens;
  return p;
}
export function eventError(e: any): string {
  const code = e?.type ?? e?.status ?? e?.code;
  return ["authentication_error", "UNAUTHENTICATED", 401].includes(code)
    ? "invalid_credentials"
    : ["permission_error", "PERMISSION_DENIED", 403].includes(code)
      ? "permission"
      : ["rate_limit_error", "RESOURCE_EXHAUSTED", 429].includes(code)
        ? "rate_limited"
        : ["overloaded_error", "UNAVAILABLE", 529, 503].includes(code)
          ? "overloaded"
          : ["not_found_error", "NOT_FOUND", 404].includes(code)
            ? "missing_model"
            : ["invalid_request_error", "INVALID_ARGUMENT", 400].includes(code)
              ? "invalid_parameters"
              : "provider_error";
}
export function nativeAdapter(
  kind: "gemini" | "anthropic",
  fetcher: typeof fetch = fetch,
): ProviderAdapter {
  return {
    async *stream(input) {
      const {
        profile,
        credential,
        messages,
        signal,
        approvedBases = [],
      } = input;
      const base = endpoint(profile.baseUrl, approvedBases),
        caps = capabilities(profile);
      parameters(profile);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      let url: string, payload: unknown;
      if (kind === "gemini") {
        if (!/^[a-zA-Z0-9._-]+$/.test(profile.modelId))
          throw new ChatError("invalid_request");
        url =
          base +
          "/models/" +
          encodeURIComponent(profile.modelId) +
          ":streamGenerateContent?alt=sse";
        headers["x-goog-api-key"] = credential;
        payload = {
          contents: messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            ...(caps.temperature ? { temperature: profile.temperature } : {}),
            ...(caps.topP ? { topP: profile.topP } : {}),
            ...(caps.outputLimit === "maxOutputTokens"
              ? { maxOutputTokens: profile.maxTokens }
              : {}),
          },
        };
      } else {
        url = base + "/messages";
        headers.Authorization = "Bearer " + credential;
        headers["anthropic-version"] = "2026-10-21";
        payload = {
          model: profile.modelId,
          messages: messages.map((m) => ({
            role: m.role,
            content: [{ type: "text", text: m.content }],
          })),
          stream: true,
          max_tokens: profile.maxTokens,
          ...(caps.temperature ? { temperature: profile.temperature } : {}),
          ...(!caps.temperature && caps.topP ? { top_p: profile.topP } : {}),
        };
      }
      let response: Response;
      try {
        response = await fetcher(url, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal,
          redirect: "manual",
        });
      } catch {
        throw new ChatError(signal.aborted ? "cancelled" : "disconnected");
      }
      if (!response.ok) {
        throw new ChatError(await responseError(response));
      }
      if (
        !response.body ||
        !response.headers.get("Content-Type")?.includes("text/event-stream")
      ) {
        await response.body?.cancel();
        throw new ChatError("malformed_stream");
      }
      let finish: string | null = null,
        total = 0,
        started = false;
      const blocks = new Map<number, string>();
      for await (const raw of sse(response.body, signal)) {
        let v: any;
        try {
          v = JSON.parse(raw);
          if (!v || typeof v !== "object") throw Error();
        } catch {
          throw new ChatError("malformed_stream");
        }
        if (v.error) throw new ChatError(eventError(v.error));
        let text = "";
        if (kind === "gemini") {
          if (v.promptFeedback?.blockReason) throw new ChatError("blocked");
          if (!Array.isArray(v.candidates)) {
            if (v.usageMetadata) continue;
            throw new ChatError("malformed_stream");
          }
          const c =
            v.candidates.find((x: any) => x.index === 0) || v.candidates[0];
          if (!c) throw new ChatError("malformed_stream");
          for (const part of c.content?.parts ?? []) {
            if (part.thought) continue;
            if (typeof part.text === "string") text += part.text;
            else if (part.functionCall || part.inlineData)
              throw new ChatError("unsupported_model");
          }
          if (c.finishReason) {
            if (!["STOP", "MAX_TOKENS"].includes(c.finishReason))
              throw new ChatError("blocked");
            finish = c.finishReason;
          }
        } else {
          if (typeof v.type !== "string")
            throw new ChatError("malformed_stream");
          switch (v.type) {
            case "message_start":
              if (started) throw new ChatError("malformed_stream");
              started = true;
              break;
            case "content_block_start":
              if (!started || !Number.isInteger(v.index) || blocks.has(v.index))
                throw new ChatError("malformed_stream");
              blocks.set(v.index, v.content_block?.type);
              if (v.content_block?.type === "text")
                text = v.content_block.text ?? "";
              else if (
                !["thinking", "redacted_thinking"].includes(
                  v.content_block?.type,
                )
              )
                throw new ChatError("unsupported_model");
              break;
            case "content_block_delta":
              if (!blocks.has(v.index)) throw new ChatError("malformed_stream");
              if (v.delta?.type === "text_delta") {
                if (
                  blocks.get(v.index) !== "text" ||
                  typeof v.delta.text !== "string"
                )
                  throw new ChatError("malformed_stream");
                text = v.delta.text;
              } else if (
                !["thinking_delta", "signature_delta"].includes(v.delta?.type)
              )
                throw new ChatError("malformed_stream");
              break;
            case "content_block_stop":
              if (!blocks.delete(v.index))
                throw new ChatError("malformed_stream");
              break;
            case "message_delta":
              if (!started) throw new ChatError("malformed_stream");
              if (v.delta?.stop_reason) {
                if (
                  !["end_turn", "max_tokens", "stop_sequence"].includes(
                    v.delta.stop_reason,
                  )
                )
                  throw new ChatError("blocked");
                finish = v.delta.stop_reason;
              }
              break;
            case "message_stop":
              if (!started || !finish || blocks.size)
                throw new ChatError("malformed_stream");
              yield { type: "complete", reason: finish };
              return;
            case "ping":
              break;
            default:
              break; // Forward-compatible non-content events never imply success.
          }
        }
        if (text) {
          if (typeof text !== "string" || (total += text.length) > 2000000)
            throw new ChatError("malformed_stream");
          yield { type: "delta", text };
        }
      }
      if (kind === "gemini" && finish) {
        yield { type: "complete", reason: finish };
        return;
      }
      throw new ChatError("disconnected");
    },
  };
}
export function adapterFor(
  profile: Profile,
  fetcher: typeof fetch = fetch,
): ProviderAdapter {
  const r = registry.find((x) => x.id === providerOf(profile));
  if (!r || r.adapter !== profile.adapter)
    throw new ChatError("invalid_request");
  if (
    r.id !== "custom" &&
    profile.baseUrl !== r.base &&
    !(r.id === "together" && profile.baseUrl === "https://api.together.xyz/v1")
  )
    throw new ChatError("disallowed_endpoint");
  return r.adapter === "openai-compatible"
    ? openAICompatible(fetcher)
    : nativeAdapter(r.adapter, fetcher);
}

async function responseError(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  let raw = "";
  try {
    if (reader) {
      const decoder = new TextDecoder();
      while (raw.length < 65536) {
        const r = await reader.read();
        if (r.done) break;
        raw += decoder.decode(r.value, { stream: true });
      }
    }
    const parsed = JSON.parse(raw);
    if (
      parsed.error?.details?.some(
        (d: any) =>
          d.reason === "API_KEY_INVALID" || d.reason === "API_KEY_EXPIRED",
      )
    )
      return "invalid_credentials";
    const mapped = eventError(parsed.error);
    if (mapped !== "provider_error") return mapped;
  } catch {
  } finally {
    await reader?.cancel().catch(() => {});
  }
  return httpError(response.status);
}
