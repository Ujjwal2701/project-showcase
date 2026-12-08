import {selectModel} from "../shared/registry.ts";
import {validateFeatures} from "../shared/multimodal.ts";
import { ChatError, type ChatEvent, type WireMessage } from "../shared/chat.ts";
import {
  body,
  customBases,
  owner,
  own,
  dto,
  unseal,
  failure,
  json,
  type Env,
} from "./core.ts";
import { adapterFor, type ProviderAdapter } from "./adapter.ts";
export async function chat(
  req: Request,
  env: Env,
  adapter?: ProviderAdapter,
  timeoutMs = 120000,
  pollMs = 750,
) {
  try {
    const user = owner(req, true),
      input = await body(req, 5000000),
      id = input.requestId;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))
      throw new ChatError("invalid_request");
    if (new URL(req.url).pathname.endsWith("/cancel")) {
      await env.DB.prepare(
        "UPDATE chat_runs SET state='cancelled' WHERE owner=? AND id=? AND state='active'",
      )
        .bind(user, id)
        .run();
      return json({ ok: true });
    }
    const messages: WireMessage[] = input.messages;
    if (
      typeof input.profileId !== "string" ||
      !Number.isInteger(input.revision) ||
      !Array.isArray(messages) ||
      !messages.length ||
      messages.length > 100 ||
      messages.some(
        (m) =>
          !m ||
          !["user", "assistant"].includes(m.role) ||
          typeof m.content !== "string" ||
          m.content.length > 100000,
      ) ||
      messages.at(-1)?.role !== "user"
    )
      throw new ChatError("invalid_request");
    const row = await own(env, user, input.profileId),
      savedProfile = dto(row);
    const profile = input.modelId === undefined ? savedProfile : selectModel(savedProfile, input.modelId);
    if (!profile) throw new ChatError("missing_model");
    validateFeatures(profile,messages,input.features??{});
    if (row.revision !== input.revision) throw new ChatError("stale_profile");
    if (!row.secret) throw new ChatError("missing_key");
    const selectedAdapter = adapter ?? adapterFor(profile);
    const credential = await unseal(env, row);
    if (
      await env.DB.prepare("SELECT id FROM chat_runs WHERE owner=? AND id=?")
        .bind(user, id)
        .first()
    )
      throw new ChatError("duplicate");
    const inserted = await env.DB.prepare(
      "INSERT OR IGNORE INTO chat_runs(owner,id,state,started) SELECT ?,?,'active',? WHERE NOT EXISTS (SELECT 1 FROM chat_runs WHERE owner=? AND state='active' AND started>?)",
    )
      .bind(user, id, Date.now(), user, Date.now() - 150000)
      .run();
    if (!inserted.meta.changes) throw new ChatError("busy");
    const abort = new AbortController();
    let finished = false,
      reason = "cancelled",
      polling = false;
    const disconnect = () => {
      abort.abort();
    };
    req.signal.addEventListener("abort", disconnect, { once: true });
    if (req.signal.aborted) abort.abort();
    const timer = setTimeout(() => {
      reason = "timeout";
      abort.abort();
    }, timeoutMs);
    const poll = setInterval(async () => {
      if (polling || finished) return;
      polling = true;
      try {
        const r = await env.DB.prepare(
          "SELECT state FROM chat_runs WHERE owner=? AND id=?",
        )
          .bind(user, id)
          .first<{ state: string }>();
        if (r?.state === "cancelled") abort.abort();
      } catch {
        reason = "provider_error";
        abort.abort();
      } finally {
        polling = false;
      }
    }, pollMs);
    const iterator = selectedAdapter.stream({
      approvedBases: customBases(env),
      profile,
      credential,
      features: input.features??{},
      messages: messages.map((m) => ({ role: m.role, content: m.content, ...(m.images?{images:m.images}:{}) })),
      signal: abort.signal,
    });
    const finish = async (state: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(poll);
      req.signal.removeEventListener("abort", disconnect);
      abort.abort();
      await iterator.return(undefined).catch(() => {});
      await env.DB.prepare(
        "UPDATE chat_runs SET state=? WHERE owner=? AND id=?",
      )
        .bind(state, user, id)
        .run()
        .catch(() => {});
    };
    const encoder = new TextEncoder(),
      encode = (e: ChatEvent) =>
        encoder.encode("data: " + JSON.stringify(e) + "\n\n");
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          if (abort.signal.aborted) throw new ChatError(reason);
          const next = await iterator.next();
          if (abort.signal.aborted) throw new ChatError(reason);
          if (next.done) throw new ChatError("disconnected");
          controller.enqueue(encode(next.value));
          if (next.value.type === "complete") {
            await finish("complete");
            controller.close();
          }
        } catch (e) {
          const code = abort.signal.aborted
            ? reason
            : e instanceof ChatError
              ? e.code
              : "disconnected";
          try {
            controller.enqueue(encode({ type: "error", code }));
            controller.close();
          } catch {}
          await finish(code === "cancelled" ? "cancelled" : "failed");
        }
      },
      async cancel() {
        abort.abort();
        await finish("cancelled");
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
