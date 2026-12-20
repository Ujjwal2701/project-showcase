import * as vscode from "vscode";

const SECRET_TOKEN_KEY = "ucagent.backendAccessToken";
const CONFIG_BASE_URL_KEY = "ucagent.baseUrl";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

interface ProjectDto { id: string; name: string; root?: string; }
interface TaskEvent { seq: number; type: string; message: string; }
interface TaskRes { id: string; status: string; events: TaskEvent[]; }
interface ApprovalDto { id: string; kind: string; summary: string; status: string; }

function validateBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  const u = new URL(trimmed);
  if (u.username || u.password) throw new Error("API Base URL must not contain credentials/userinfo.");
  if (u.search || u.hash) throw new Error("API Base URL must not contain query or fragment.");
  if (u.protocol === "https:") return trimmed;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return trimmed;
  throw new Error("HTTP allowed on loopback only (127.0.0.1, localhost). Use HTTPS remotely.");
}

async function apiRequest<T>(
  ctx: vscode.ExtensionContext,
  path: string,
  init: RequestInit = {},
  auth = true
): Promise<T> {
  const rawUrl = ctx.globalState.get<string>(CONFIG_BASE_URL_KEY, "");
  if (!rawUrl) throw new Error("Run 'UCAgent: Configure Backend & Token' first.");
  const base = validateBaseUrl(rawUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) {
    const token = await ctx.secrets.get(SECRET_TOKEN_KEY);
    if (!token) throw new Error("Backend Bearer token missing. Run Configure.");
    headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch(`${base}${path}`, { ...init, headers, redirect: "error" });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export function activate(ctx: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("Universal Coding Agent");
  let activeTaskId: string | undefined;
  let pollTimer: NodeJS.Timeout | undefined;
  let lastSeq = -1;

  const stopPolling = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = undefined; }
  };

  const startPolling = (taskId: string) => {
    stopPolling();
    activeTaskId = taskId;
    lastSeq = -1;
    output.show(true);
    output.appendLine(`--- Polling task ${taskId} ---`);
    pollTimer = setInterval(async () => {
      try {
        const res = await apiRequest<TaskRes>(ctx, `/v1/tasks/${encodeURIComponent(taskId)}`);
        const fresh = res.events.filter(e => e.seq > lastSeq).sort((a, b) => a.seq - b.seq);
        for (const ev of fresh) {
          lastSeq = ev.seq;
          output.appendLine(`#${ev.seq} [${ev.type}] ${ev.message}`);
        }
        if (res.status === "awaiting_approval") {
          vscode.window.showWarningMessage(`Task ${taskId} awaits approval.`, "Review").then(choice => {
            if (choice === "Review") vscode.commands.executeCommand("ucagent.approvals");
          });
        }
        if (["succeeded", "failed", "cancelled"].includes(res.status)) {
          output.appendLine(`--- Task ${taskId} finished: ${res.status} ---`);
          stopPolling();
        }
      } catch (e: any) {
        output.appendLine(`[POLL ERROR] ${e.message}`);
        stopPolling();
      }
    }, 1500);
  };

  ctx.subscriptions.push(
    output,
    vscode.commands.registerCommand("ucagent.configure", async () => {
      const current = ctx.globalState.get<string>(CONFIG_BASE_URL_KEY, "http://127.0.0.1:8765");
      const url = await vscode.window.showInputBox({
        prompt: "Backend API Base URL (HTTPS remote; HTTP loopback only)",
        value: current,
        ignoreFocusOut: true
      });
      if (!url) return;
      try { validateBaseUrl(url); } catch (e: any) {
        vscode.window.showErrorMessage(e.message); return;
      }
      const token = await vscode.window.showInputBox({
        prompt: "Backend Access Token (stored in VS Code SecretStorage)",
        password: true,
        ignoreFocusOut: true
      });
      if (token === undefined) return;
      const nextUrl = url.trim().replace(/\/+$/, "");
      const prevUrl = ctx.globalState.get<string>(CONFIG_BASE_URL_KEY, "");
      if (prevUrl && prevUrl !== nextUrl && !token.trim()) {
        await ctx.secrets.delete(SECRET_TOKEN_KEY);
        vscode.window.showWarningMessage("Base URL changed: previous Bearer token cleared. Enter a token for the new host.");
      } else {
        await ctx.secrets.store(SECRET_TOKEN_KEY, token.trim());
      }
      await ctx.globalState.update(CONFIG_BASE_URL_KEY, nextUrl);
      try {
        const h = await apiRequest<{ status: string; version: string }>(ctx, "/v1/health", {}, false);
        vscode.window.showInformationMessage(`UCAgent connected: ${h.status} (v${h.version})`);
      } catch (e: any) {
        vscode.window.showErrorMessage(`Saved, but health check failed: ${e.message}`);
      }
    }),

    vscode.commands.registerCommand("ucagent.runTask", async () => {
      try {
        const { projects } = await apiRequest<{ projects: ProjectDto[] }>(ctx, "/v1/projects");
        if (!projects.length) { vscode.window.showWarningMessage("No projects registered."); return; }
        const pick = await vscode.window.showQuickPick(
          projects.map(p => ({ label: p.name, description: p.root || p.id, id: p.id })),
          { placeHolder: "Select project" }
        );
        if (!pick) return;
        const mode = await vscode.window.showQuickPick(["plan", "agent"], { placeHolder: "Execution mode" });
        if (!mode) return;
        const prompt = await vscode.window.showInputBox({ prompt: "Coding prompt", ignoreFocusOut: true });
        if (!prompt) return;
        const res = await apiRequest<{ id: string; status: string }>(ctx, "/v1/tasks", {
          method: "POST",
          body: JSON.stringify({ project_id: pick.id, prompt, mode })
        });
        vscode.window.showInformationMessage(`Task started: ${res.id} (${res.status})`);
        startPolling(res.id);
      } catch (e: any) {
        vscode.window.showErrorMessage(e.message);
      }
    }),

    vscode.commands.registerCommand("ucagent.approvals", async () => {
      if (!activeTaskId) { vscode.window.showInformationMessage("No active task."); return; }
      try {
        const { approvals } = await apiRequest<{ approvals: ApprovalDto[] }>(
          ctx, `/v1/tasks/${encodeURIComponent(activeTaskId)}/approvals`
        );
        const pending = approvals.filter(a => a.status === "pending");
        if (!pending.length) { vscode.window.showInformationMessage("No pending approvals."); return; }
        for (const a of pending) {
          const decision = await vscode.window.showWarningMessage(
            `[${a.kind}] ${a.summary}`, { modal: true }, "Approve", "Reject"
          );
          if (!decision) continue;
          const approved = decision === "Approve";
          const res = await apiRequest<{ id: string; status: string }>(
            ctx,
            `/v1/tasks/${encodeURIComponent(activeTaskId)}/approvals/${encodeURIComponent(a.id)}`,
            { method: "POST", body: JSON.stringify({ approved }) }
          );
          output.appendLine(`[APPROVAL] ${res.id} -> ${res.status}`);
        }
      } catch (e: any) {
        vscode.window.showErrorMessage(e.message);
      }
    }),

    vscode.commands.registerCommand("ucagent.cancelTask", async () => {
      if (!activeTaskId) { vscode.window.showInformationMessage("No active task."); return; }
      try {
        const res = await apiRequest<{ status: string }>(
          ctx, `/v1/tasks/${encodeURIComponent(activeTaskId)}/cancel`, { method: "POST", body: "{}" }
        );
        output.appendLine(`[CANCEL] Server returned status: ${res.status}`);
        if (["succeeded", "failed", "cancelled"].includes(res.status)) stopPolling();
      } catch (e: any) {
        vscode.window.showErrorMessage(e.message);
      }
    })
  );
}

export function deactivate() {}
