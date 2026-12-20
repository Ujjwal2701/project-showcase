import { openUrl } from "@tauri-apps/plugin-opener";
import { AgentApiClient, ApiError, validateHttpsUrl, validateLocalPreviewUrl, type CommandDto, type ProjectDto } from "./api";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const api = new AgentApiClient();

let projects: ProjectDto[] = [];
let selectedProjectId = "";
let activeTaskId = "";
let activeTaskStatus = "";
let pollTimer: number | undefined;
let lastSeq = -1;
let cwd = "";
let openFilePath = "";
let openFileSha = "";

const isTerminal = (s: string) => s === "succeeded" || s === "failed" || s === "cancelled";

function showStatus(msg: string, isInfo = false) {
  const bar = $("statusBar");
  bar.textContent = msg;
  bar.classList.toggle("info", isInfo);
  bar.classList.remove("hidden");
}
function clearStatus() { $("statusBar").classList.add("hidden"); }

function setTaskStatus(status: string) {
  activeTaskStatus = status;
  $("taskBadge").textContent = status || "idle";
  $("stopTaskBtn").classList.toggle("hidden", !status || isTerminal(status));
}

function appendChat(role: string, text: string) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = `${role.toUpperCase()}: ${text}`;
  $("chatList").appendChild(div);
  $("chatList").scrollTop = $("chatList").scrollHeight;
}

async function refreshProjects() {
  try {
    clearStatus();
    const res = await api.listProjects();
    projects = res.projects;
    const sel = $<HTMLSelectElement>("projectSelect");
    sel.innerHTML = "";
    for (const p of projects) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.root ? `${p.name} (${p.root})` : p.name;
      sel.appendChild(opt);
    }
    if (projects.length && !projects.some(p => p.id === selectedProjectId)) {
      selectedProjectId = projects[0].id;
    }
    sel.value = selectedProjectId;
  } catch (e: any) { showStatus(e.message || String(e)); }
}

function startPolling(taskId: string) {
  if (pollTimer) clearInterval(pollTimer);
  activeTaskId = taskId;
  lastSeq = -1;
  $("logsView").textContent = "";
  $("logCount").textContent = "0";
  let count = 0;

  const tick = async () => {
    try {
      const res = await api.getTask(taskId);
      setTaskStatus(res.status);
      const fresh = res.events.filter(e => e.seq > lastSeq).sort((a, b) => a.seq - b.seq);
      for (const ev of fresh) {
        lastSeq = ev.seq;
        count++;
        $("logsView").textContent += `#${ev.seq} [${ev.type}] ${ev.message}\n`;
        if (ev.type === "message") appendChat("agent", ev.message);
        if (ev.type === "error") appendChat("error", ev.message);
        if (ev.type === "approval") appendChat("approval", ev.message);
      }
      $("logCount").textContent = String(count);
      if (res.status === "awaiting_approval") await refreshApprovals();
      if (isTerminal(res.status) && pollTimer) { clearInterval(pollTimer); pollTimer = undefined; }
    } catch (e: any) {
      showStatus(`Polling error: ${e.message}`);
      if (pollTimer) { clearInterval(pollTimer); pollTimer = undefined; }
    }
  };
  void tick();
  pollTimer = window.setInterval(tick, 1500);
}

async function refreshApprovals() {
  if (!activeTaskId) return;
  try {
    const res = await api.getApprovals(activeTaskId);
    const list = $("approvalsList");
    list.innerHTML = "";
    const pending = res.approvals.filter(a => a.status === "pending").length;
    $("apprCount").textContent = String(pending);
    for (const a of res.approvals) {
      const card = document.createElement("div");
      card.className = "card";
      const header = document.createElement("strong");
      header.textContent = a.kind;
      const statusText = document.createTextNode(` [${a.status.toUpperCase()}]\n`);
      const summary = document.createElement("span");
      summary.className = "mono";
      summary.textContent = a.summary;
      card.append(header, statusText, summary);
      if (a.status === "pending") {
        const row = document.createElement("div");
        row.className = "row";
        const ok = document.createElement("button");
        ok.className = "primary"; ok.textContent = "Approve";
        ok.onclick = () => decideApproval(a.id, true);
        const no = document.createElement("button");
        no.className = "danger"; no.textContent = "Reject";
        no.onclick = () => decideApproval(a.id, false);
        row.append(ok, no);
        card.appendChild(row);
      }
      list.appendChild(card);
    }
  } catch (e: any) { showStatus(e.message); }
}

async function decideApproval(approvalId: string, approved: boolean) {
  try {
    await api.decideApproval(activeTaskId, approvalId, approved);
    await refreshApprovals();
  } catch (e: any) { showStatus(e.message); }
}

async function loadDir(path: string) {
  if (!selectedProjectId) return showStatus("Select a project first.");
  try {
    const res = await api.listFiles(selectedProjectId, path);
    cwd = res.path;
    $("cwdLabel").textContent = "/" + cwd.replace(/^\/+/, "");
    const list = $("fileList");
    list.innerHTML = "";
    const sorted = [...res.entries].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
    for (const entry of sorted) {
      const btn = document.createElement("button");
      btn.className = "file-item";
      btn.textContent = `${entry.type === "dir" ? "[D]" : "[F]"} ${entry.name}`;
      btn.onclick = () => (entry.type === "dir" ? loadDir(entry.path) : openFile(entry.path));
      list.appendChild(btn);
    }
  } catch (e: any) { showStatus(e.message); }
}

async function openFile(path: string) {
  if (!selectedProjectId) return;
  try {
    $("conflictBanner").classList.add("hidden");
    const res = await api.readFile(selectedProjectId, path);
    openFilePath = res.path;
    openFileSha = res.sha256;
    $("openFileLabel").textContent = res.path;
    $("shaLabel").textContent = `sha256:${res.sha256.slice(0, 12)}`;
    $<HTMLTextAreaElement>("editorArea").value = res.content;
    $<HTMLButtonElement>("saveFileBtn").disabled = true;
    if (/\.html?$/i.test(res.path)) {
      const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';">`;
      $<HTMLIFrameElement>("previewFrame").srcdoc = `${cspMeta}\n${res.content}`;
    }
  } catch (e: any) { showStatus(e.message); }
}

async function saveFile() {
  if (!selectedProjectId || !openFilePath || !openFileSha) return;
  if (!window.confirm(`Save '${openFilePath}'?\nExpected SHA-256: ${openFileSha.slice(0, 12)}`)) return;
  try {
    const content = $<HTMLTextAreaElement>("editorArea").value;
    const res = await api.saveFile(selectedProjectId, openFilePath, content, openFileSha);
    openFileSha = res.sha256;
    $("shaLabel").textContent = `sha256:${res.sha256.slice(0, 12)}`;
    $<HTMLButtonElement>("saveFileBtn").disabled = true;
    $("conflictBanner").classList.add("hidden");
    showStatus(`Saved ${res.path}`, true);
    if (/\.html?$/i.test(res.path)) {
      const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';">`;
      $<HTMLIFrameElement>("previewFrame").srcdoc = `${cspMeta}\n${content}`;
    }
  } catch (e: any) {
    if (e instanceof ApiError && e.status === 409) {
      $("conflictBanner").textContent = "Conflict (409): File changed on server. Reload before saving.";
      $("conflictBanner").classList.remove("hidden");
    } else {
      showStatus(e.message);
    }
  }
}

async function loadCommands() {
  if (!selectedProjectId) return showStatus("Select a project first.");
  try {
    const res = await api.listCommands(selectedProjectId);
    const list = $("commandsList");
    list.innerHTML = "";
    res.commands.forEach((cmd: CommandDto) => {
      const card = document.createElement("div");
      card.className = "card";
      const title = document.createElement("strong");
      title.textContent = cmd.name;
      const argvSpan = document.createElement("span");
      argvSpan.className = "mono";
      argvSpan.textContent = cmd.argv.join(" ");
      card.append(title, document.createTextNode("\n"), argvSpan);
      const btn = document.createElement("button");
      btn.className = "primary";
      btn.textContent = "Run Command";
      btn.onclick = async () => {
        if (!window.confirm(`Run approved command '${cmd.name}'?\nargv: ${cmd.argv.join(" ")}`)) return;
        try {
          const r = await api.runCommand(selectedProjectId, cmd.name, "");
          setTaskStatus(r.status);
          startPolling(r.task_id);
          showStatus(`Started '${cmd.name}' (${r.task_id})`, true);
        } catch (err: any) { showStatus(err.message); }
      };
      card.appendChild(document.createElement("br"));
      card.appendChild(btn);
      list.appendChild(card);
    });
  } catch (e: any) { showStatus(e.message); }
}

// Wire events
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab, .tab-view").forEach(el => el.classList.remove("active"));
    btn.classList.add("active");
    $(`tab-${(btn as HTMLElement).dataset.tab}`).classList.add("active");
  });
});

$("toggleSettingsBtn").onclick = () => $("settingsPanel").classList.toggle("hidden");
$("refreshProjectsBtn").onclick = refreshProjects;
$("projectSelect").onchange = e => { selectedProjectId = (e.target as HTMLSelectElement).value; cwd = ""; };

$("saveConnBtn").onclick = async () => {
  const nextBase = $<HTMLInputElement>("baseUrlInput").value.trim().replace(/\/+$/, "");
  const prevBase = api.baseUrl.trim().replace(/\/+$/, "");
  if (prevBase && prevBase !== nextBase && $<HTMLInputElement>("tokenInput").value === api.token) {
    $<HTMLInputElement>("tokenInput").value = "";
    api.token = "";
    showStatus("Base URL changed: Bearer token cleared for security. Enter token for the new host.");
    return;
  }
  api.baseUrl = nextBase;
  api.token = $<HTMLInputElement>("tokenInput").value;
  try {
    const h = await api.health();
    $("healthBadge").textContent = `${h.status} v${h.version}`;
    showStatus("Connected to backend.", true);
    await refreshProjects();
  } catch (e: any) {
    $("healthBadge").textContent = "error";
    showStatus(e.message);
  }
};

$("regProjBtn").onclick = async () => {
  try {
    const p = await api.createProject($<HTMLInputElement>("newProjName").value.trim(), $<HTMLInputElement>("newProjRoot").value.trim());
    showStatus(`Registered ${p.name}`, true);
    await refreshProjects();
    selectedProjectId = p.id;
  } catch (e: any) { showStatus(e.message); }
};

$("loadProvBtn").onclick = async () => {
  try {
    const m = await api.getProvider();
    $<HTMLInputElement>("provUrl").value = m.base_url;
    $<HTMLInputElement>("provModel").value = m.model_id;
    $("provStatus").textContent = m.configured ? "(configured)" : "(not configured)";
  } catch (e: any) { showStatus(e.message); }
};

$("saveProvBtn").onclick = async () => {
  const keyEl = $<HTMLInputElement>("provKey");
  try {
    const m = await api.putProvider($<HTMLInputElement>("provUrl").value.trim(), $<HTMLInputElement>("provModel").value.trim(), keyEl.value);
    keyEl.value = "";
    $("provStatus").textContent = m.configured ? "(configured)" : "(not configured)";
    showStatus("Provider updated on server.", true);
  } catch (e: any) { showStatus(e.message); }
};

$("sendPromptBtn").onclick = async () => {
  const prompt = $<HTMLTextAreaElement>("promptInput").value.trim();
  const mode = $<HTMLSelectElement>("modeSelect").value as "plan" | "agent";
  if (!selectedProjectId || !prompt) return showStatus("Select a project and enter a prompt.");
  try {
    $<HTMLTextAreaElement>("promptInput").value = "";
    appendChat("user", prompt);
    const res = await api.createTask(selectedProjectId, prompt, mode);
    setTaskStatus(res.status);
    startPolling(res.id);
  } catch (e: any) { showStatus(e.message); }
};

$("stopTaskBtn").onclick = async () => {
  if (!activeTaskId) return;
  try {
    const res = await api.cancelTask(activeTaskId);
    setTaskStatus(res.status);
    if (isTerminal(res.status) && pollTimer) { clearInterval(pollTimer); pollTimer = undefined; }
  } catch (e: any) { showStatus(e.message); }
};

$("refreshApprBtn").onclick = refreshApprovals;
$("dirRefreshBtn").onclick = () => loadDir(cwd);
$("dirUpBtn").onclick = () => loadDir(cwd.replace(/\/+$/, "").split("/").slice(0, -1).join("/"));
$("editorArea").addEventListener("input", () => { $<HTMLButtonElement>("saveFileBtn").disabled = !openFilePath; });
$("reloadFileBtn").onclick = () => openFilePath && openFile(openFilePath);
$("saveFileBtn").onclick = saveFile;
$("refreshCmdsBtn").onclick = loadCommands;

$("openExternalBtn").onclick = async () => {
  try {
    const safeUrl = validateHttpsUrl($<HTMLInputElement>("httpsPreviewInput").value);
    await openUrl(safeUrl);
  } catch (e: any) { showStatus(e.message); }
};

$("openLocalPreviewBtn").onclick = async () => {
  try {
    const safeLocal = validateLocalPreviewUrl("http://127.0.0.1:8766");
    await openUrl(safeLocal);
  } catch (e: any) { showStatus(e.message); }
};
