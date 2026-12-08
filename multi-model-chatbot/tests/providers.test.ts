import { test } from "node:test";
import assert from "node:assert/strict";
import { registry, capabilities, provenance } from "../shared/registry.ts";
import { adapterFor, eventError } from "../server/adapter.ts";
import {
  ChatError,
  applyEvent,
  type Profile,
  type Message,
} from "../shared/chat.ts";
import { endpoint } from "../server/core.ts";
const frame = (v: unknown) =>
  "data: " + (typeof v === "string" ? v : JSON.stringify(v)) + "\n\n";
const claude = [
  { type: "message_start", message: { model: "exact-id" } },
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Hello" },
  },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" } },
  { type: "message_stop" },
]
  .map(frame)
  .join("");
const gemini = frame({
  candidates: [
    {
      index: 0,
      content: {
        parts: [{ text: "private thought", thought: true }, { text: "Hello" }],
      },
      finishReason: "STOP",
    },
  ],
});
const compatible =
  frame({
    choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: null }],
  }) +
  frame({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) +
  frame("[DONE]");
const stream = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/event-stream" } });
const controller = () => new AbortController();
const profiles = registry.map(
  (r) =>
    ({
      id: r.id,
      name: r.name,
      provider: r.id,
      adapter: r.adapter,
      modelId: "exact-id",
      baseUrl: r.base || "https://inference.example.com/v1",
      revision: 1,
      hasKey: true,
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 123,
    }) satisfies Profile,
);
const approvedBases = ["https://inference.example.com/v1"];
const messages = [
  { role: "user" as const, content: "Hi" },
  { role: "assistant" as const, content: "Earlier" },
  { role: "user" as const, content: "Next" },
];
for (const profile of profiles) {
  const data =
    profile.provider === "anthropic"
      ? claude
      : profile.provider === "gemini"
        ? gemini
        : compatible;
  test(
    profile.provider +
      ": routing, payload, normalization, conservative parameters",
    async () => {
      let captured: any;
      const a = adapterFor(profile, async (url, init) => {
        captured = { url, init, payload: JSON.parse(String(init!.body)) };
        return stream(data);
      });
      const output = [];
      for await (const x of a.stream({
        profile,
        credential: "mock-key",
        messages,
        signal: controller().signal,
        approvedBases,
      }))
        output.push(x);
      assert.deepEqual(
        output.map((x) => x.type),
        ["delta", "complete"],
      );
      assert.equal((output[0] as any).text, "Hello");
      assert.ok(!String(captured.url).includes("mock-key"));
      assert.equal(captured.init.redirect, "manual");
      if (profile.provider === "gemini") {
        assert.equal(
          captured.url,
          profile.baseUrl + "/models/exact-id:streamGenerateContent?alt=sse",
        );
        assert.equal(captured.init.headers["x-goog-api-key"], "mock-key");
        assert.equal(captured.payload.contents[1].role, "model");
        assert.deepEqual(captured.payload.generationConfig, {});
      } else {
        assert.equal(captured.payload.model, "exact-id");
        assert.equal(captured.payload.messages[1].role, "assistant");
        assert.equal(captured.payload.temperature, undefined);
        assert.equal(captured.payload.top_p, undefined);
        assert.equal(captured.init.headers.Authorization, "Bearer mock-key");
        if (profile.provider === "anthropic") {
          assert.equal(
            captured.init.headers["anthropic-version"],
            "2026-10-21",
          );
          assert.equal(captured.payload.max_tokens, 123);
          assert.deepEqual(captured.payload.messages[0].content, [
            { type: "text", text: "Hi" },
          ]);
        } else assert.equal(captured.payload.max_tokens, undefined);
      }
    },
  );
  test(
    profile.provider + ": cancellation aborts request and reader",
    async () => {
      const abort = controller();
      let cancelled = false,
        seen: unknown;
      const a = adapterFor(profile, async (_, init) => {
        seen = init!.signal;
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(
                new TextEncoder().encode(
                  data
                    .split("data: ")
                    .slice(0, profile.provider === "anthropic" ? 4 : 2)
                    .join("data: "),
                ),
              );
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      });
      const it = a.stream({
        profile,
        credential: "mock-key",
        messages,
        signal: abort.signal,
        approvedBases,
      });
      await it.next();
      const pending = it.next();
      abort.abort();
      await assert.rejects(pending);
      assert.equal(seen, abort.signal);
      assert.ok(cancelled);
    },
  );
  test(profile.provider + ": HTTP error mapping and redaction", async () => {
    for (const [status, code] of [
      [401, "invalid_credentials"],
      [403, "permission"],
      [429, "rate_limited"],
      [404, "missing_model"],
      [503, "overloaded"],
    ] as const) {
      await assert.rejects(
        async () => {
          for await (const _ of adapterFor(
            profile,
            async () => new Response("mock-key", { status }),
          ).stream({
            profile,
            credential: "mock-key",
            messages,
            signal: controller().signal,
            approvedBases,
          })) {
          }
        },
        (e: unknown) =>
          e instanceof ChatError &&
          e.code === code &&
          !e.message.includes("mock-key"),
      );
    }
  });
}
for (const provider of ["gemini", "anthropic"] as const)
  test(
    provider + ": mid-stream malformed/disconnect retains partial",
    async () => {
      const profile = profiles.find((p) => p.provider === provider)!;
      const partial =
        provider === "gemini"
          ? frame({
              candidates: [{ content: { parts: [{ text: "partial" }] } }],
            })
          : claude.split("data: ").slice(0, 4).join("data: ");
      for (const tail of ["", frame("invalid-json")]) {
        let m: Message = {
          id: "m",
          role: "assistant",
          text: "",
          state: "queued",
        };
        try {
          for await (const event of adapterFor(profile, async () =>
            stream(partial + tail),
          ).stream({
            profile,
            credential: "mock-key",
            messages,
            signal: controller().signal,
          }))
            m = applyEvent(m, event);
          assert.fail();
        } catch (e) {
          assert.ok(e instanceof ChatError);
          m = applyEvent(m, { type: "error", code: e.code });
        }
        assert.equal(m.state, "failed");
        assert.ok(m.text.length > 0);
      }
    },
  );
test("capabilities are per-model and provenance remains an immutable snapshot", () => {
  const p: Profile = {
    ...profiles[0],
    capabilities: {
      modelId: "exact-id",
      text: true,
      stream: true,
      temperature: true,
      topP: false,
      outputLimit: "max_completion_tokens",
      source: "manual",
    },
  };
  const old = provenance(p);
  p.modelId = "other";
  p.name = "Edited";
  assert.equal(capabilities(p).temperature, false);
  assert.equal(old.modelId, "exact-id");
  assert.notEqual(old.profileName, p.name);
});
test("custom unapproved endpoint and protocol spoofing are rejected", async () => {
  const p = profiles.at(-1)!;
  await assert.rejects(
    async () => {
      for await (const _ of adapterFor(p).stream({
        profile: p,
        credential: "x",
        messages,
        signal: controller().signal,
      })) {
      }
    },
    (e: unknown) => e instanceof ChatError && e.code === "disallowed_endpoint",
  );
  assert.throws(() => adapterFor({ ...profiles[0], adapter: "gemini" }));
  for (const u of [
    "https://127.0.0.1/v1",
    "http://example.com/v1",
    "https://a.localhost/v1",
  ])
    assert.throws(() => endpoint(u, [u]));
});
test("OpenRouter and native stream errors map without leaking raw messages", () => {
  assert.equal(eventError({ code: 429, message: "secret" }), "rate_limited");
  assert.equal(eventError({ type: "overloaded_error" }), "overloaded");
  assert.equal(eventError({ status: "RESOURCE_EXHAUSTED" }), "rate_limited");
});

test('native enabled capabilities translate to protocol fields',async()=>{
 for(const provider of ['gemini','anthropic'] as const){const p:Profile={...profiles.find(p=>p.provider===provider)!,capabilities:{modelId:'exact-id',text:true,stream:true,temperature:true,topP:false,outputLimit:provider==='gemini'?'maxOutputTokens':'max_tokens',source:'manual'}};let payload:any;
 for await(const _ of adapterFor(p,async(_,init)=>{payload=JSON.parse(String(init!.body));return stream(provider==='gemini'?gemini:claude)}).stream({profile:p,credential:'x',messages,signal:controller().signal})){}
 const params=provider==='gemini'?payload.generationConfig:payload;assert.equal(params.temperature,.7);assert.equal(params.topP,undefined);assert.equal(params.top_p,undefined);assert.equal(params[provider==='gemini'?'maxOutputTokens':'max_tokens'],123);
 }
});
test('non-streaming capability blocks requests before fetch',async()=>{const p:Profile={...profiles[0],capabilities:{modelId:'exact-id',text:true,stream:false,temperature:false,topP:false,outputLimit:'none',source:'manual'}};let called=false;await assert.rejects(async()=>{for await(const _ of adapterFor(p,async()=>{called=true;return stream(compatible)}).stream({profile:p,credential:'x',messages,signal:controller().signal})){}},(e:unknown)=>e instanceof ChatError&&e.code==='unsupported_model');assert.equal(called,false);});
test('Gemini API_KEY_INVALID maps to credential error without exposing body',async()=>{const p=profiles[1];await assert.rejects(async()=>{for await(const _ of adapterFor(p,async()=>Response.json({error:{details:[{reason:'API_KEY_INVALID'}],message:'private'}},{status:400})).stream({profile:p,credential:'x',messages,signal:controller().signal})){}},(e:unknown)=>e instanceof ChatError&&e.code==='invalid_credentials');});
test('Gemini safety block and Claude overload are failures',async()=>{for(const [p,data,code] of [[profiles[1],frame({promptFeedback:{blockReason:'SAFETY'}}),'blocked'],[profiles[2],frame({type:'error',error:{type:'overloaded_error'}}),'overloaded']] as const){await assert.rejects(async()=>{for await(const _ of adapterFor(p,async()=>stream(data)).stream({profile:p,credential:'x',messages,signal:controller().signal})){}},(e:unknown)=>e instanceof ChatError&&e.code===code);}});
