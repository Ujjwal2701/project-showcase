import { registry, providerOf, capabilities } from "../shared/registry.ts";
import { ChatError, type Profile } from "../shared/chat.ts";
export interface Statement {
  bind(...args: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  PROVIDER_VAULT_KEY?: string;
  CUSTOM_PROVIDER_BASE_URLS?: string;
}
export const bases: string[] = [
  ...registry.filter((r) => r.id !== "custom").map((r) => r.base),
  "https://api.together.xyz/v1",
];
export function customBases(env: Env): string[] {
  try {
    const v = JSON.parse(env.CUSTOM_PROVIDER_BASE_URLS ?? "[]");
    return Array.isArray(v)
      ? v.filter((x: unknown) => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}
export function endpoint(raw: string, approved: string[] = []) {
  if (typeof raw !== "string" || /[\\%]/.test(raw))
    throw new ChatError("disallowed_endpoint");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ChatError("disallowed_endpoint");
  }
  const value = u.href.replace(/\/$/, "");
  if (
    u.username ||
    u.password ||
    u.port ||
    u.search ||
    u.hash ||
    u.protocol !== "https:" ||
    !/^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(u.hostname) ||
    /(^|\.)(localhost|local|internal|lan|home|test|invalid|onion)$/.test(u.hostname) ||
    (!bases.includes(value) && !approved.includes(value))
  )
    throw new ChatError("disallowed_endpoint");
  return value;
}
export function owner(req: Request, mutate = false) {
  const id = req.headers.get("oai-authenticated-user-id");
  if (!id) throw new ChatError("unauthenticated");
  if (
    mutate &&
    (req.headers.get("Origin") !== new URL(req.url).origin ||
      req.headers.get("X-Chat-Request") !== "1" ||
      !req.headers.get("Content-Type")?.startsWith("application/json"))
  )
    throw new ChatError("invalid_request");
  return id;
}
export async function body(req: Request, maxBytes = 150000): Promise<any> {
  const reader = req.body?.getReader();
  if (!reader) throw new ChatError("invalid_request");
  let size = 0,
    text = "";
  const d = new TextDecoder();
  try {
    while (true) {
      const x = await reader.read();
      if (x.done) break;
      size += x.value.length;
      if (size > maxBytes) throw new ChatError("invalid_request");
      text += d.decode(x.value, { stream: true });
    }
    return JSON.parse(text + d.decode());
  } catch {
    throw new ChatError("invalid_request");
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
export function failure(e: unknown) {
  const code = e instanceof ChatError ? e.code : "provider_error";
  return json(
    { error: code },
    code === "unauthenticated"
      ? 401
      : code === "not_found"
        ? 404
        : ["busy", "duplicate", "stale_profile"].includes(code)
          ? 409
          : 400,
  );
}
export type Row = {
  owner: string;
  id: string;
  config: string;
  secret: string | null;
  revision: number;
};
export async function own(env: Env, user: string, id: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM profiles WHERE owner=? AND id=?",
  )
    .bind(user, id)
    .first<Row>();
  if (!row) throw new ChatError("not_found");
  return row;
}
export function dto(row: Row): Profile {
  const config = JSON.parse(row.config);
  return {
    ...config,
    provider: providerOf(config),
    capabilities: capabilities(config),
    id: row.id,
    revision: row.revision,
    hasKey: !!row.secret,
  };
}
const encode = (a: Uint8Array) => btoa(String.fromCharCode(...a));
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function key(env: Env) {
  try {
    const bytes = decode(env.PROVIDER_VAULT_KEY ?? "");
    if (bytes.length !== 32) throw Error();
    return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  } catch {
    throw new ChatError("vault_unavailable");
  }
}
export async function seal(env: Env, user: string, id: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(user + ":" + id),
    },
    await key(env),
    new TextEncoder().encode(value),
  );
  return encode(iv) + "." + encode(new Uint8Array(data));
}
export async function unseal(env: Env, row: Row) {
  try {
    const [iv, data] = row.secret!.split(".");
    return new TextDecoder().decode(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: decode(iv),
          additionalData: new TextEncoder().encode(row.owner + ":" + row.id),
        },
        await key(env),
        decode(data),
      ),
    );
  } catch {
    throw new ChatError("vault_unavailable");
  }
}
