import { test } from "node:test";
import assert from "node:assert/strict";
import { openAICompatible } from "../server/adapter.ts";
import {
  applyEvent,
  ChatError,
  sse,
  type Profile,
  type Message,
} from "../shared/chat.ts";
import { endpoint, seal, unseal, type Env, type Row } from "../server/core.ts";
import { chat } from "../server/chat.ts";
import { providers } from "../server/providers.ts";
const profile: Profile = {
  capabilities: {
    modelId: "exact-model",
    text: true,
    stream: true,
    temperature: true,
    topP: true,
    outputLimit: "max_completion_tokens",
    source: "manual",
  },
  id: "profile",
  name: "Test",
  adapter: "openai-compatible",
  baseUrl: "https://api.openai.com/v1",
  modelId: "exact-model",
  temperature: 0.5,
  topP: 0.9,
  maxTokens: 100,
  hasKey: true,
  revision: 1,
};
const frame = (v: unknown) =>
  "data: " + (typeof v === "string" ? v : JSON.stringify(v)) + "\r\n\r\n";
const chunk = (content: string, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta: { content }, finish_reason }],
});
const good =
  frame(chunk("Hello 🌍")) + frame(chunk("", "stop")) + frame("[DONE]");
const response = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/event-stream" } });
const input = () => ({
  profile,
  credential: "test-secret",
  messages: [{ role: "user" as const, content: "Hi" }],
  signal: new AbortController().signal,
});
async function collect(text: string) {
  const out = [];
  for await (const e of openAICompatible(async () => response(text)).stream(
    input(),
  ))
    out.push(e);
  return out;
}
test("routes exact model, parameters and messages through server-only bearer", async () => {
  let called = false;
  const adapter = openAICompatible(async (url, init) => {
    called = true;
    assert.equal(url, profile.baseUrl + "/chat/completions");
    const b = JSON.parse(String(init!.body));
    assert.equal(b.model, "exact-model");
    assert.equal(b.temperature, 0.5);
    assert.equal(b.top_p, 0.9);
    assert.equal(b.max_completion_tokens, 100);
    assert.equal(init!.redirect, "manual");
    assert.equal(
      (init!.headers as Record<string, string>).Authorization,
      "Bearer test-secret",
    );
    return response(good);
  });
  const got = [];
  for await (const e of adapter.stream(input())) got.push(e);
  assert.ok(called);
  assert.deepEqual(got, [
    { type: "delta", text: "Hello 🌍" },
    { type: "complete", reason: "stop" },
  ]);
});
test("SSE handles one-byte UTF8 chunks, CRLF and comments", async () => {
  const bytes = new TextEncoder().encode(": keepalive\r\n\r\n" + good);
  let i = 0;
  const body = new ReadableStream({
    pull(c) {
      i < bytes.length ? c.enqueue(bytes.slice(i, ++i)) : c.close();
    },
  });
  const out = [];
  for await (const x of sse(body, new AbortController().signal)) out.push(x);
  assert.equal(JSON.parse(out[0]).choices[0].delta.content, "Hello 🌍");
  assert.equal(out.at(-1), "[DONE]");
});
for (const [status, code] of [
  [401, "invalid_credentials"],
  [403, "permission"],
  [429, "rate_limited"],
  [500, "provider_error"],
  [302, "provider_error"],
] as const)
  test("HTTP " + status + " gives a redacted error", async () => {
    await assert.rejects(
      async () => {
        for await (const _ of openAICompatible(
          async () => new Response("test-secret provider body", { status }),
        ).stream(input())) {
        }
      },
      (e: unknown) =>
        e instanceof ChatError &&
        e.code === code &&
        !e.message.includes("secret"),
    );
  });
for (const [tail, code] of [
  ["", "disconnected"],
  ["data: not-json\n\n", "malformed_stream"],
  [frame({ error: { message: "secret" } }), "provider_error"],
  [frame("[DONE]"), "malformed_stream"],
] as const)
  test("partial retained after " + code + " " + tail.slice(0, 8), async () => {
    let message: Message = {
      id: "m",
      role: "assistant",
      text: "",
      state: "queued",
    };
    try {
      for await (const event of openAICompatible(async () =>
        response(frame(chunk("partial")) + tail),
      ).stream(input()))
        message = applyEvent(message, event);
      assert.fail("must fail");
    } catch (e) {
      assert.ok(e instanceof ChatError);
      assert.equal(e.code, code);
      message = applyEvent(message, { type: "error", code });
    }
    assert.equal(message.text, "partial");
    assert.equal(message.state, "failed");
  });
test("abort cancels underlying body reader and request signal", async () => {
  const abort = new AbortController();
  let cancelled = false,
    observed: AbortSignal | null = null;
  const adapter = openAICompatible(async (_, init) => {
    observed = init!.signal as AbortSignal;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(frame(chunk("partial"))));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  });
  const it = adapter.stream({ ...input(), signal: abort.signal });
  assert.equal((await it.next()).value?.type, "delta");
  const pending = it.next();
  abort.abort();
  await assert.rejects(pending);
  assert.ok(cancelled);
  assert.equal(observed, abort.signal);
});
test("terminal responses ignore late deltas", () => {
  for (const state of ["failed", "cancelled", "complete"] as const) {
    const m: Message = { id: "x", role: "assistant", text: "keep", state };
    assert.deepEqual(applyEvent(m, { type: "delta", text: "late" }), m);
  }
});
test("endpoint allowlist rejects local IP, credentials, queries and redirect tricks", () => {
  for (const url of [
    "http://localhost:11434/v1",
    "https://127.0.0.1/v1",
    "https://api.openai.com.evil.test/v1",
    "https://user:secret@api.openai.com/v1",
    "https://api.openai.com/v1?key=abc",
    "https://api.openai.com/v1#x",
    "https://api.openai.com/%76%31",
  ])
    assert.throws(() => endpoint(url));
  assert.equal(endpoint("https://api.openai.com/v1/"), profile.baseUrl);
});
// Deterministic D1 substitute exercises owner predicates and atomic run admission.
function database() {
  const rows = new Map<string, Row>(),
    runs = new Map<string, { state: string; started: number }>();
  const db = {
    prepare(sql: string) {
      let args: any[] = [];
      return {
        bind(...a: any[]) {
          args = a;
          return this;
        },
        async first<T>() {
          let value: any = null;
          if (sql.includes("FROM profiles"))
            value = rows.get(args[0] + ":" + args[1]);
          else if (sql.includes("FROM chat_runs"))
            value = runs.get(args[0] + ":" + args[1]);
          return (value as T) ?? null;
        },
        async all<T>() {
          return {
            results: [...rows.values()].filter(
              (r) => r.owner === args[0],
            ) as T[],
          };
        },
        async run() {
          let changes = 0;
          if (sql.startsWith("INSERT INTO profiles")) {
            const [owner, id, config, secret, revision] = args;
            rows.set(owner + ":" + id, { owner, id, config, secret, revision });
            changes = 1;
          } else if (sql.startsWith("UPDATE profiles")) {
            const [config, secret, revision, user, id, old] = args;
            const r = rows.get(user + ":" + id);
            if (r && r.revision === old) {
              rows.set(user + ":" + id, { ...r, config, secret, revision });
              changes = 1;
            }
          } else if (sql.startsWith("DELETE FROM profiles")) {
            changes = Number(rows.delete(args[0] + ":" + args[1]));
          } else if (sql.startsWith("INSERT OR IGNORE")) {
            const [user, id, started, , cutoff] = args;
            const k = user + ":" + id;
            if (
              !runs.has(k) &&
              ![...runs.entries()].some(
                ([key, r]) =>
                  key.startsWith(user + ":") &&
                  r.state === "active" &&
                  r.started > cutoff,
              )
            ) {
              runs.set(k, { state: "active", started });
              changes = 1;
            }
          } else if (sql.startsWith("UPDATE chat_runs")) {
            const isCancel = sql.includes("SET state='cancelled'");
            const [state, user, id] = isCancel ? ["cancelled", ...args] : args;
            const r = runs.get(user + ":" + id);
            if (r) {
              r.state = state;
              changes = 1;
            }
          }
          return { meta: { changes } };
        },
      };
    },
  };
  return { db, rows, runs };
}
function request(path: string, data: unknown, user = "alice", method = "POST") {
  return new Request("https://site.test/api/" + path, {
    method,
    headers: {
      "oai-authenticated-user-id": user,
      Origin: "https://site.test",
      "X-Chat-Request": "1",
      "Content-Type": "application/json",
    },
    ...(method === "GET" ? {} : { body: JSON.stringify(data) }),
  });
}
async function fixture() {
  const store = database();
  const env: Env = { DB: store.db, PROVIDER_VAULT_KEY: btoa("x".repeat(32)) };
  const row: Row = {
    owner: "alice",
    id: "profile",
    config: JSON.stringify(profile),
    secret: await seal(env, "alice", "profile", "secret-test"),
    revision: 1,
  };
  store.rows.set("alice:profile", row);
  return { env, ...store, row };
}
const runId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const chatBody = (revision = 1) => ({
  requestId: runId,
  profileId: "profile",
  revision,
  messages: [{ role: "user", content: "Hi" }],
});
test("AES uses random IVs and binds credentials to owner and profile", async () => {
  const { env, row } = await fixture();
  assert.equal(await unseal(env, row), "secret-test");
  assert.notEqual(
    await seal(env, "alice", "profile", "secret-test"),
    row.secret,
  );
  await assert.rejects(() => unseal(env, { ...row, owner: "bob" }));
});
test("gateway enforces owner and revision before adapter invocation", async () => {
  const { env } = await fixture();
  let called = false;
  const adapter = {
    async *stream() {
      called = true;
      yield { type: "complete" as const, reason: "stop" };
    },
  };
  const a = await chat(request("chat", chatBody(), "bob"), env, adapter);
  assert.equal(a.status, 404);
  const b = await chat(request("chat", chatBody(2)), env, adapter);
  assert.equal(b.status, 409);
  const c = await chat(request("chat", chatBody(), ""), env, adapter);
  assert.equal(c.status, 401);
  assert.equal(called, false);
});
test("gateway stops duplicate submissions and concurrent requests", async () => {
  const { env } = await fixture();
  const a = await chat(request("chat", chatBody()), env, {
    async *stream() {
      yield { type: "delta" as const, text: "x" };
      yield { type: "complete" as const, reason: "stop" };
    },
  });
  const duplicate = await chat(request("chat", chatBody()), env);
  assert.equal(duplicate.status, 409);
  const busy = await chat(
    request("chat", {
      ...chatBody(),
      requestId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
    }),
    env,
  );
  assert.equal(busy.status, 409);
  await a.text();
});
test("gateway timeout preserves partial and aborts upstream", async () => {
  const { env } = await fixture();
  let aborted = false;
  const a = await chat(
    request("chat", chatBody()),
    env,
    {
      async *stream({ signal }) {
        yield { type: "delta" as const, text: "partial" };
        await new Promise<void>((resolve) =>
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true },
          ),
        );
        throw new ChatError("cancelled");
      },
    },
    15,
    5,
  );
  const output = await a.text();
  assert.ok(output.includes("partial"));
  assert.ok(output.includes("timeout"));
  assert.ok(aborted);
});
test("separate Stop request aborts active upstream and keeps partial", async () => {
  const { env } = await fixture();
  let aborted = false;
  const a = await chat(
    request("chat", chatBody()),
    env,
    {
      async *stream({ signal }) {
        yield { type: "delta" as const, text: "partial" };
        await new Promise<void>((resolve) =>
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true },
          ),
        );
        throw new ChatError("cancelled");
      },
    },
    1000,
    5,
  );
  const reader = a.body!.getReader();
  await reader.read();
  const reading = reader.read();
  await chat(request("chat/cancel", { requestId: runId }), env);
  const tail = await reading;
  assert.ok(new TextDecoder().decode(tail.value).includes("cancelled"));
  assert.ok(aborted);
  await reader.cancel();
});
test("profile credentials are write-only, replaceable, removable and owner-scoped", async () => {
  const { env } = await fixture();
  const payload = {
    ...profile,
    name: "New profile",
    keyAction: "replace",
    key: "secret-1",
  };
  const created = await providers(request("providers", payload), env);
  const p = (await created.json()) as Profile;
  assert.equal(p.hasKey, true);
  assert.ok(!JSON.stringify(p).includes("secret-1"));
  const denied = await providers(
    request(
      "providers/" + p.id,
      { ...payload, revision: p.revision },
      "bob",
      "PUT",
    ),
    env,
  );
  assert.equal(denied.status, 404);
  const changed = await providers(
    request(
      "providers/" + p.id,
      { ...payload, key: "secret-2", revision: p.revision },
      "alice",
      "PUT",
    ),
    env,
  );
  const p2 = (await changed.json()) as Profile;
  assert.equal(p2.revision, 2);
  const removed = await providers(
    request(
      "providers/" + p.id,
      { ...payload, keyAction: "remove", revision: 2 },
      "alice",
      "PUT",
    ),
    env,
  );
  assert.equal(((await removed.json()) as Profile).hasKey, false);
  assert.equal(
    (
      await providers(
        request("providers/" + p.id, { revision: 3 }, "alice", "DELETE"),
        env,
      )
    ).status,
    200,
  );
});

test('M8 rejects cross-origin writes and cross-user cancellation', async()=>{
 const {env,runs}=await fixture();
 const bad=request('providers',{...profile,keyAction:'keep'});bad.headers.set('Origin','https://evil.example');
 assert.equal((await providers(bad,env)).status,400);
 runs.set('alice:'+runId,{state:'active',started:Date.now()});
 await chat(request('chat/cancel',{requestId:runId},'bob'),env);
 assert.equal(runs.get('alice:'+runId)?.state,'active');
 assert.deepEqual(await (await providers(request('providers',{},'bob','GET'),env)).json(),[]);
 assert.equal((await providers(request('providers/profile',{revision:1},'bob','DELETE'),env)).status,404);
});
test('M8 capability allowlist excludes extra credential-shaped properties',async()=>{
 const {env,rows}=await fixture();
 const r=await providers(request('providers',{...profile,keyAction:'keep',capabilities:{...profile.capabilities,key:'do-not-persist-this',nested:{secret:'do-not-persist-this'}}}),env);
 assert.equal(r.status,200);assert.ok(!(await r.text()).includes('do-not-persist-this'));
 assert.ok(![...rows.values()].some(r=>r.config.includes('do-not-persist-this')));
});
test('M8 stale concurrent deletion reports conflict rather than false success',async()=>{
 const {env}=await fixture();const prepare=env.DB.prepare.bind(env.DB);
 env.DB.prepare=(sql:string)=>{const q=prepare(sql);if(sql.startsWith('DELETE FROM profiles'))q.run=async()=>({meta:{changes:0}});return q;};
 const r=await providers(request('providers/profile',{revision:1},'alice','DELETE'),env);
 assert.equal(r.status,409);assert.equal((await r.json() as any).error,'stale_profile');
});
test('M8 even administrator allowlist rejects reserved internal names',()=>{
 for(const host of ['metadata.google.internal','router.home','machine.local','service.lan','a.localhost','fake.test','fake.invalid','hidden.onion']){
  const url='https://'+host+'/v1';assert.throws(()=>endpoint(url,[url]));
 }
});
test('M8 changing credential destination requires replacement or removal',async()=>{
 const {env}=await fixture();
 const r=await providers(request('providers/profile',{...profile,provider:'custom',baseUrl:'https://api.deepseek.com/v1',revision:1,keyAction:'keep'},'alice','PUT'),env);
 assert.equal(r.status,400);assert.equal((await r.json() as any).error,'invalid_request');
});

test('M8 one encrypted credential serves only explicitly saved model IDs',async()=>{
 const {env,rows}=await fixture();
 const first={modelId:'exact-model',capabilities:profile.capabilities,temperature:.5,topP:.9,maxTokens:100};
 const second={modelId:'second-model',temperature:.7,topP:1,maxTokens:200};
 const result=await providers(request('providers',{...profile,keyAction:'replace',key:'shared-secret',models:[first,second]}),env);
 assert.equal(result.status,200);const p=await result.json() as Profile;
 assert.equal(p.models?.length,2);assert.equal(rows.get('alice:'+p.id)?.secret?.split('.').length,2);
 let captured:any;
 const r=await chat(request('chat',{...chatBody(),profileId:p.id,modelId:'second-model'}),env,{async *stream(input){captured=input;yield {type:'complete',reason:'stop'};}});
 await r.text();assert.equal(captured.profile.modelId,'second-model');assert.equal(captured.credential,'shared-secret');assert.equal(captured.profile.capabilities.temperature,false);
 const missing=await chat(request('chat',{...chatBody(),profileId:p.id,modelId:'not-saved'}),env);
 assert.equal((await missing.json() as any).error,'missing_model');
 const legacy=await chat(request('chat',{...chatBody(),requestId:crypto.randomUUID()}),env,{async *stream(input){assert.equal(input.profile.modelId,'exact-model');yield {type:'complete',reason:'stop'};}});await legacy.text();
});
test('M8 model list rejects duplicates and over-limit lists',async()=>{
 const {env}=await fixture();for(const models of [[profile,profile],Array.from({length:31},(_,i)=>({...profile,modelId:'m'+i}))]){
 assert.equal((await providers(request('providers',{...profile,keyAction:'keep',models}),env)).status,400);
 }
});
