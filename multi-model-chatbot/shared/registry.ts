import type { Profile } from "./chat.ts";
export type ProviderId =
  | "openai"
  | "gemini"
  | "anthropic"
  | "openrouter"
  | "nvidia"
  | "groq"
  | "deepseek"
  | "together"
  | "custom";
export type Capabilities = {
  images?: boolean;
  reasoning?: "none" | "low" | "medium" | "high";
  search?: boolean;
  modelId: string;
  text: boolean;
  stream: boolean;
  temperature: boolean;
  topP: boolean;
  outputLimit:
    "none" | "max_tokens" | "max_completion_tokens" | "maxOutputTokens";
  source: "manual" | "conservative";
};
export const registry = [
  {
    id: "openai",
    name: "OpenAI",
    base: "https://api.openai.com/v1",
    adapter: "openai-compatible",
  },
  {
    id: "gemini",
    name: "Gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    adapter: "gemini",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    base: "https://api.anthropic.com/v1",
    adapter: "anthropic",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    adapter: "openai-compatible",
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    base: "https://integrate.api.nvidia.com/v1",
    adapter: "openai-compatible",
  },
  {
    id: "groq",
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    adapter: "openai-compatible",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    base: "https://api.deepseek.com/v1",
    adapter: "openai-compatible",
  },
  {
    id: "together",
    name: "Together AI",
    base: "https://api.together.ai/v1",
    adapter: "openai-compatible",
  },
  {
    id: "custom",
    name: "Custom OpenAI-compatible",
    base: "",
    adapter: "openai-compatible",
  },
] as const;
export function providerOf(
  p: Pick<Profile, "baseUrl" | "provider">,
): ProviderId {
  return (
    p.provider ??
    registry.find((r) => r.base === p.baseUrl)?.id ??
    (p.baseUrl === "https://api.together.xyz/v1" ? "together" : "custom")
  );
}
export function capabilities(
  p: Pick<Profile, "modelId" | "capabilities" | "provider" | "baseUrl">,
): Capabilities {
  if (p.capabilities?.modelId === p.modelId) {
    const c = p.capabilities;
    return {modelId:c.modelId,text:c.text,stream:c.stream,temperature:c.temperature,topP:c.topP,outputLimit:c.outputLimit,source:c.source,images:c.images,reasoning:c.reasoning,search:c.search};
  }
  const provider = providerOf(p);
  return {
    modelId: p.modelId,
    text: true,
    stream: true,
    temperature: false,
    topP: false,
    outputLimit: provider === "anthropic" ? "max_tokens" : "none",
    source: "conservative",
  };
}
export function provenance(p: Profile) {
  return {
    provider: providerOf(p),
    profileId: p.id,
    profileName: p.name,
    baseUrl: p.baseUrl,
    modelId: p.modelId,
    revision: p.revision,
  };
}

export function modelsOf(p: Profile) {
  return p.models?.length ? p.models : [{modelId:p.modelId, capabilities:capabilities(p), temperature:p.temperature, topP:p.topP, maxTokens:p.maxTokens}];
}
export function selectModel(p: Profile, modelId: string): Profile | undefined {
  const model = modelsOf(p).find(m=>m.modelId===modelId);
  return model ? {...p,...model,capabilities:capabilities({...p,...model})} : undefined;
}
