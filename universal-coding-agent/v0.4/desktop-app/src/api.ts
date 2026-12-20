import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export interface ProjectDto { id: string; name: string; root?: string; }
export interface ProviderMeta { base_url: string; model_id: string; configured: boolean; }
export interface TaskEvent { seq: number; type: string; message: string; }
export interface TaskStatusRes { id: string; status: string; events: TaskEvent[]; }
export interface ApprovalDto { id: string; kind: string; summary: string; status: string; }
export interface FileEntry { name: string; path: string; type: "file" | "dir"; }
export interface CommandDto { name: string; argv: string[]; }

export class ApiError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

export function validateBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) throw new ApiError("API Base URL is required.");
  const u = new URL(trimmed);
  if (u.username || u.password) throw new ApiError("API Base URL must not contain credentials/userinfo.");
  if (u.search || u.hash) throw new ApiError("API Base URL must not contain query or fragment.");
  if (u.protocol === "https:") return trimmed;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return trimmed;
  throw new ApiError("Cleartext HTTP is restricted to loopback (127.0.0.1, localhost). Use HTTPS remotely.");
}

export function validateHttpsUrl(raw: string): string {
  const trimmed = raw.trim();
  const u = new URL(trimmed);
  if (u.username || u.password) throw new ApiError("Preview URL must not contain credentials/userinfo.");
  if (u.protocol !== "https:" || !u.hostname) throw new ApiError("External preview URL must use https://");
  return trimmed;
}

export function validateLocalPreviewUrl(raw = "http://127.0.0.1:8766"): string {
  const trimmed = raw.trim();
  const u = new URL(trimmed);
  if (u.username || u.password) throw new ApiError("Local preview URL must not contain credentials.");
  if (u.protocol === "http:" && u.hostname === "127.0.0.1" && u.port === "8766") return trimmed;
  throw new ApiError("Local preview server must be http://127.0.0.1:8766");
}

export class AgentApiClient {
  constructor(public baseUrl = "", public token = "") {}

  private async req<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
    const base = validateBaseUrl(this.baseUrl);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (auth) {
      if (!this.token.trim()) throw new ApiError("Backend Bearer token is required.");
      headers["Authorization"] = `Bearer ${this.token.trim()}`;
    }
    const res = await tauriFetch(`${base}${path}`, { ...init, headers, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      throw new ApiError(`Refusing redirect (HTTP ${res.status}) to protect Bearer token.`, res.status);
    }
    const text = await res.text();
    if (!res.ok) throw new ApiError(`HTTP ${res.status}: ${text.slice(0, 240) || res.statusText}`, res.status);
    return (text ? JSON.parse(text) : {}) as T;
  }

  health() { return this.req<{ status: string; version: string }>("/v1/health", {}, false); }
  listProjects() { return this.req<{ projects: ProjectDto[] }>("/v1/projects"); }
  createProject(name: string, root: string) {
    return this.req<ProjectDto>("/v1/projects", { method: "POST", body: JSON.stringify({ name, root }) });
  }
  getProvider() { return this.req<ProviderMeta>("/v1/provider"); }
  putProvider(base_url: string, model_id: string, api_key: string) {
    return this.req<ProviderMeta>("/v1/provider", { method: "PUT", body: JSON.stringify({ base_url, model_id, api_key }) });
  }
  createTask(project_id: string, prompt: string, mode: "plan" | "agent") {
    return this.req<{ id: string; status: string }>("/v1/tasks", { method: "POST", body: JSON.stringify({ project_id, prompt, mode }) });
  }
  getTask(id: string) { return this.req<TaskStatusRes>(`/v1/tasks/${encodeURIComponent(id)}`); }
  cancelTask(id: string) { return this.req<{ id?: string; status: string }>(`/v1/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" }); }
  getApprovals(id: string) { return this.req<{ approvals: ApprovalDto[] }>(`/v1/tasks/${encodeURIComponent(id)}/approvals`); }
  decideApproval(taskId: string, approvalId: string, approved: boolean) {
    return this.req<{ id: string; status: string }>(`/v1/tasks/${encodeURIComponent(taskId)}/approvals/${encodeURIComponent(approvalId)}`, {
      method: "POST", body: JSON.stringify({ approved })
    });
  }
  listFiles(projectId: string, path: string) {
    return this.req<{ path: string; entries: FileEntry[] }>(`/v1/projects/${encodeURIComponent(projectId)}/files?path=${encodeURIComponent(path)}`);
  }
  readFile(projectId: string, path: string) {
    return this.req<{ path: string; content: string; sha256: string }>(`/v1/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(path)}`);
  }
  saveFile(projectId: string, path: string, content: string, expected_sha256: string) {
    return this.req<{ path: string; sha256: string }>(`/v1/projects/${encodeURIComponent(projectId)}/file`, {
      method: "PUT", body: JSON.stringify({ path, content, expected_sha256 })
    });
  }
  listCommands(projectId: string) {
    return this.req<{ commands: CommandDto[] }>(`/v1/projects/${encodeURIComponent(projectId)}/commands`);
  }
  runCommand(projectId: string, name: string, cwd = "") {
    return this.req<{ task_id: string; status: string }>(`/v1/projects/${encodeURIComponent(projectId)}/commands`, {
      method: "POST", body: JSON.stringify({ name, cwd })
    });
  }
  getMemory(projectId: string) {
    return this.req<{ text: string }>(`/v1/projects/${encodeURIComponent(projectId)}/memory`);
  }
  putMemory(projectId: string, text: string) {
    return this.req<{ text: string }>(`/v1/projects/${encodeURIComponent(projectId)}/memory`, {
      method: "PUT", body: JSON.stringify({ text })
    });
  }
  searchProject(projectId: string, q: string) {
    return this.req<{ query: string; hits: Array<{ path: string; line: number; text: string }> }>(
      `/v1/projects/${encodeURIComponent(projectId)}/search?q=${encodeURIComponent(q)}`
    );
  }
}
