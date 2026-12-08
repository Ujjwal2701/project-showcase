import { registry, capabilities, providerOf } from "../shared/registry.ts";
import { ChatError } from "../shared/chat.ts";
import {
  customBases,
  owner,
  body,
  own,
  dto,
  endpoint,
  seal,
  unseal,
  json,
  failure,
  type Row,
  type Env,
} from "./core.ts";
import { httpError } from "./adapter.ts";
function configuration(input: any, env: Env) {
  if (
    !input ||
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 80 ||
    !registry.some(
      (r) => r.id === providerOf(input) && r.adapter === input.adapter,
    ) ||
    typeof input.modelId !== "string" ||
    !input.modelId.trim() ||
    input.modelId.length > 200
  )
    throw new ChatError("invalid_request");
  for (const [field, min, max] of [
    ["temperature", 0, 2],
    ["topP", 0, 1],
    ["maxTokens", 1, 32768],
  ] as const) {
    if (
      typeof input[field] !== "number" ||
      !Number.isFinite(input[field]) ||
      input[field] < min ||
      input[field] > max
    )
      throw new ChatError("invalid_request");
  }
  if (!Number.isInteger(input.maxTokens))
    throw new ChatError("invalid_request");
  const provider = providerOf(input),
    entry = registry.find((r) => r.id === provider)!;
  const baseUrl = endpoint(input.baseUrl, customBases(env));
  if (
    provider !== "custom" &&
    baseUrl !== entry.base &&
    !(provider === "together" && baseUrl === "https://api.together.xyz/v1")
  )
    throw new ChatError("disallowed_endpoint");
  const c = capabilities(input);
  if (
    input.capabilities &&
    (input.capabilities.modelId !== input.modelId ||
      ["text", "stream", "temperature", "topP"].some(
        (k) => typeof input.capabilities[k] !== "boolean",
      ))
  )
    throw new ChatError("invalid_request");
  if ((c.images !== undefined && typeof c.images !== 'boolean') || (c.search !== undefined && typeof c.search !== 'boolean') || (c.reasoning !== undefined && !['none','low','medium','high'].includes(c.reasoning)) || (c.images && !['openai','openrouter'].includes(provider)) || (c.search && provider!=='openrouter') || (c.reasoning && c.reasoning!=='none' && provider!=='openai')) throw new ChatError('invalid_parameters');
  const limits =
    provider === "gemini"
      ? ["none", "maxOutputTokens"]
      : provider === "anthropic"
        ? ["max_tokens"]
        : provider === "openai" || provider === "groq"
          ? ["none", "max_completion_tokens"]
          : provider === "custom"
            ? ["none", "max_tokens", "max_completion_tokens"]
            : ["none", "max_tokens"];
  if (
    !limits.includes(c.outputLimit) ||
    (provider === "anthropic" && c.temperature && c.topP) ||
    (c.topP && input.topP === 0) ||
    (provider === "anthropic" && c.temperature && input.temperature > 1)
  )
    throw new ChatError("invalid_parameters");
  return {
    provider,
    capabilities: {
      modelId: c.modelId, text: c.text, stream: c.stream,
      temperature: c.temperature, topP: c.topP, outputLimit: c.outputLimit,
      images: c.images ?? false, reasoning: c.reasoning ?? "none", search: c.search ?? false,
      source: input.capabilities ? "manual" : "conservative",
    },
    name: input.name.trim(),
    adapter: input.adapter,
    baseUrl,
    modelId: input.modelId.trim(),
    temperature: input.temperature,
    topP: input.topP,
    maxTokens: input.maxTokens,
  };
}
export async function providers(
  req: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
) {
  try {
    const user = owner(req, req.method !== "GET"),
      parts = new URL(req.url).pathname.split("/").filter(Boolean),
      id = parts[2];
    if (req.method === "GET") {
      const r = await env.DB.prepare("SELECT * FROM profiles WHERE owner=?")
        .bind(user)
        .all<Row>();
      return json(r.results.map(dto));
    }
    const input = await body(req);
    if (parts[3] === "test") {
      const r = await own(env, user, id),
        p = dto(r);
      if (!r.secret) throw new ChatError("missing_key");
      const abort = new AbortController(),
        timer = setTimeout(() => abort.abort(), 10000);
      try {
        const provider = providerOf(p);
        const credential = await unseal(env, r);
        if (provider === "custom") throw new ChatError("discovery_unavailable");
        const result = await fetcher(
          endpoint(p.baseUrl, customBases(env)) +
            (provider === "gemini"
              ? "/models/" + encodeURIComponent(p.modelId)
              : "/models"),
          {
            headers:
              provider === "gemini"
                ? { "x-goog-api-key": credential }
                : provider === "anthropic"
                  ? {
                      Authorization: "Bearer " + credential,
                      "anthropic-version": "2026-10-21",
                    }
                  : { Authorization: "Bearer " + credential },
            signal: abort.signal,
            redirect: "manual",
          },
        );
        if (!result.ok) {
          await result.body?.cancel();
          throw new ChatError(httpError(result.status));
        }
        const raw = await result.text();
        if (raw.length > 2000000) throw new ChatError("provider_error");
        let v: any;
        try {
          v = JSON.parse(raw);
        } catch {
          throw new ChatError("provider_error");
        }
        if (provider === "gemini") {
          if (v.name !== "models/" + p.modelId)
            throw new ChatError("discovery_unavailable");
        } else {
          if (!Array.isArray(v.data))
            throw new ChatError("discovery_unavailable");
          if (!v.data.some((m: any) => m.id === p.modelId))
            throw new ChatError("discovery_unavailable");
        }
        return json({
          ok: true,
          message:
            "Model appears in the catalog. Generation has not been tested.",
        });
      } catch (e) {
        if (e instanceof ChatError) throw e;
        throw new ChatError(abort.signal.aborted ? "timeout" : "disconnected");
      } finally {
        clearTimeout(timer);
      }
    }
    const old = id ? await own(env, user, id) : null;
    if (old && input.revision !== old.revision)
      throw new ChatError("stale_profile");
    if (req.method === "DELETE" && old) {
      const deleted = await env.DB.prepare(
        "DELETE FROM profiles WHERE owner=? AND id=? AND revision=?",
      )
        .bind(user, id, old.revision)
        .run();
      if (!deleted.meta.changes) throw new ChatError("stale_profile");
      return json({ ok: true });
    }
    if (!["POST", "PUT"].includes(req.method))
      throw new ChatError("invalid_request");
    const config = configuration(input, env);
    if (input.models !== undefined && (!Array.isArray(input.models) || !input.models.length || input.models.length > 30)) throw new ChatError("invalid_request");
    const models = (input.models ?? [input]).map((m:any)=> {
      const checked = configuration({...input,modelId:m.modelId,capabilities:m.capabilities,temperature:m.temperature,topP:m.topP,maxTokens:m.maxTokens,models:undefined},env);
      return {modelId:checked.modelId,capabilities:checked.capabilities,temperature:checked.temperature,topP:checked.topP,maxTokens:checked.maxTokens};
    });
    if (new Set(models.map((m:any)=>m.modelId)).size !== models.length || !models.some((m:any)=>m.modelId===config.modelId)) throw new ChatError("invalid_request");
    const storedConfig = {...config,models},
      profileId = old?.id ?? crypto.randomUUID();
    let secret = old?.secret ?? null;
    if (!["keep", "replace", "remove"].includes(input.keyAction))
      throw new ChatError("invalid_request");
    if (
      old &&
      dto(old).baseUrl !== config.baseUrl &&
      input.keyAction === "keep" &&
      secret
    )
      throw new ChatError("invalid_request");
    if (input.keyAction === "replace") {
      if (
        typeof input.key !== "string" ||
        input.key.length < 1 ||
        input.key.length > 4096 ||
        /[\r\n]/.test(input.key)
      )
        throw new ChatError("invalid_request");
      secret = await seal(env, user, profileId, input.key);
    }
    if (input.keyAction === "remove") secret = null;
    const revision = (old?.revision ?? 0) + 1;
    if (old) {
      const r = await env.DB.prepare(
        "UPDATE profiles SET config=?,secret=?,revision=? WHERE owner=? AND id=? AND revision=?",
      )
        .bind(
          JSON.stringify(storedConfig),
          secret,
          revision,
          user,
          profileId,
          old.revision,
        )
        .run();
      if (!r.meta.changes) throw new ChatError("stale_profile");
    } else
      await env.DB.prepare(
        "INSERT INTO profiles(owner,id,config,secret,revision) VALUES(?,?,?,?,?)",
      )
        .bind(user, profileId, JSON.stringify(storedConfig), secret, revision)
        .run();
    return json({ ...storedConfig, id: profileId, revision, hasKey: !!secret });
  } catch (e) {
    return failure(e);
  }
}
