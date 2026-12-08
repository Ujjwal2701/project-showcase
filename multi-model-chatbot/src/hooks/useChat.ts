import {prepareContext,type Memory} from "../../shared/memory";
import {validateFeatures,type Features} from "../../shared/multimodal";
import {attachedPrompt,type Attachment} from "../multimodal/files";
import {uploadChat} from "../multimodal/upload";
import { LOCAL_MODE } from "../localMode";
import { provenance } from "../../shared/registry";
import { useState, useRef, useEffect } from "react";
import {
  sse,
  applyEvent,
  ChatError,
  type ChatEvent,
  type Message,
  type Profile,
  type WireMessage,
} from "../../shared/chat";
import { HistoryStore, emptyWorkspace, mergeImport, type Thread, type Workspace } from '../storage/history';
export type { Thread } from '../storage/history';
export default function useChat(memory:Memory,memoryReady:boolean) {
  const [threads, setThreads] = useState<Thread[]>([]),
    [threadId, setThreadId] = useState<string | null>(null),
    [blankDraft, setBlankDraft] = useState(""),
    [busy, setBusy] = useState(false);
  const [attachments,setAttachments]=useState<Attachment[]>([]),[uploadProgress,setUploadProgress]=useState<number|null>(null),[sendError,setSendError]=useState("");
  const [ready, setReady] = useState(false), [storageError, setStorageError] = useState(''), [saving, setSaving] = useState(false);
  const store = useRef<HistoryStore | null>(null), queue = useRef(Promise.resolve()), generation = useRef(0);
  const scheduled = useRef<string|null>(null);
  const snapshot = useRef<Workspace>(emptyWorkspace());
  snapshot.current = {threads, threadId, blankDraft};
  const load = async () => {
    try {
      store.current ??= new HistoryStore(window.indexedDB);
      const w = await store.current.load();
      scheduled.current=JSON.stringify(w);
      setThreads(w.threads); setThreadId(w.threadId); setBlankDraft(w.blankDraft); setReady(true); setStorageError('');
    } catch (e) { setStorageError('Local history could not be loaded. Enable browser storage, close other app tabs, and retry. Saved data has not been overwritten.'); }
  };
  useEffect(() => { void load(); }, []);
  const persist = (force=false) => {
    if (!ready) return;
    const w = snapshot.current, signature=JSON.stringify(w);
    if(!force && signature===scheduled.current)return;
    scheduled.current=signature;
    const n = ++generation.current;
    setSaving(true);
    queue.current = queue.current.then(async () => {
      try { await store.current!.save(w); if(n===generation.current)setStorageError(''); }
      catch(e) { if(n===generation.current)scheduled.current=null; setStorageError((e as Error).message); }
      finally { if(n===generation.current)setSaving(false); }
    });
  };
  useEffect(() => { if(ready) persist(); }, [threads, threadId, blankDraft, ready]);
  const lock = useRef(false),
    running = useRef<{ abort: AbortController; requestId: string } | null>(
      null,
    );
  const thread = threads.find((t) => t.id === threadId),
    draft = thread?.draft ?? blankDraft;
  const update = (id: string, fn: (t: Thread) => Thread) =>
    setThreads((ts) => ts.map((t) => (t.id === id ? {...fn(t), updatedAt: Date.now()} : t)));
  const setDraft = (value: string) =>
    threadId
      ? update(threadId, (t) => ({ ...t, draft: value }))
      : setBlankDraft(value);
  const stop = () => {
    const r = running.current;
    if (!r) return;
    r.abort.abort();
    void fetch(LOCAL_MODE ? "/api/local/cancel" : "/api/chat/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Request": "1" },
      body: JSON.stringify({ requestId: r.requestId }),
      keepalive: true,
    }).catch(() => {});
  };
  useEffect(
    () => () => {
      running.current?.abort.abort();
    },
    [],
  );
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (busy || saving || storageError || attachments.length) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, saving, storageError, attachments.length]);
  async function send(profile: Profile, retry?: Message, features:Features={}) {
    if (!ready || lock.current || (!retry && !draft.trim()&&!attachments.length)) return;
    setSendError("");
    if(!memoryReady){setSendError("Load local memory settings before sending. Open Personalization to retry.");return;}
    if(!LOCAL_MODE&&!navigator.onLine){setSendError("offline");return;}
    features=retry?.features??features;
    const previous =
      retry?.provenance ??
      thread?.messages.filter((m) => m.provenance).at(-1)?.provenance;
    if (
      previous &&
      (previous.provider !== (LOCAL_MODE ? {...provenance(profile),provider:"ollama" as const} : provenance(profile)).provider ||
        previous.baseUrl !== profile.baseUrl) &&
      !window.confirm(
        "Send the existing conversation context to " +
          profile.name +
          " (" +
          profile.baseUrl +
          ")? Selecting a provider alone sends nothing.",
      )
    )
      return;

    const id = threadId ?? crypto.randomUUID(),
      requestId = crypto.randomUUID(),
      messageId = crypto.randomUUID(),
      submitted = attachedPrompt(draft,attachments);
    let context: WireMessage[] = retry?.context ?? [
      ...(thread?.messages ?? [])
        .filter((m) => m.role === "user" || m.state === "complete")
        .map((m) => ({ role: m.role, content: m.text,...(m.images?{images:m.images}:{}) })),
      { role: "user", content: submitted.trim(),...(attachments.some(a=>a.kind==="image")?{images:attachments.filter(a=>a.kind==="image").map(a=>a.value)}:{}) },
    ];
    if(!retry)try{context=prepareContext(context,memory,LOCAL_MODE?512:profile.maxTokens);}catch(e){setSendError((e as Error).message);return;}
    try{if(LOCAL_MODE){if(context.some(m=>m.images?.length)||features.think||features.search)throw new ChatError('unsupported_attachment');}else validateFeatures(profile,context,features);}catch(e){setSendError(e instanceof ChatError?e.code:'invalid_attachment');return;}
    lock.current=true;setBusy(true);
    const assistant: Message = {
      features,
      id: messageId,
      role: "assistant",
      text: "",
      state: "queued",
      provenance: (LOCAL_MODE ? {...provenance(profile),provider:"ollama" as const} : provenance(profile)),
      profileId: profile.id,
      model: profile.modelId,
      context,
    };
    if (!threadId) {
      setThreads((ts) => [
        ...ts,
        {
          id,
          createdAt: Date.now(), updatedAt: Date.now(),
          title: submitted.slice(0, 48) || "New conversation",
          draft: "",
          messages: [
            {
              id: crypto.randomUUID(),
              role: "user",
              provenance: (LOCAL_MODE ? {...provenance(profile),provider:"ollama" as const} : provenance(profile)),
              text: submitted.trim(),
              images:attachments.filter(a=>a.kind==="image").map(a=>a.value),attachmentNames:attachments.map(a=>a.name),
              state: "complete",
            },
            assistant,
          ],
        },
      ]);
      setBlankDraft("");
      setThreadId(id);
    } else
      update(id, (t) => ({
        ...t,
        draft: retry ? t.draft : "",
        messages: [
          ...t.messages,
          ...(retry
            ? []
            : [
                {
                  id: crypto.randomUUID(),
                  role: "user" as const,
                  provenance: (LOCAL_MODE ? {...provenance(profile),provider:"ollama" as const} : provenance(profile)),
                  text: submitted.trim(),
                  images:attachments.filter(a=>a.kind==="image").map(a=>a.value),attachmentNames:attachments.map(a=>a.name),
                  state: "complete" as const,
                },
              ]),
          assistant,
        ],
      }));
    const patch = (fn: (m: Message) => Message) =>
      update(id, (t) => ({
        ...t,
        messages: t.messages.map((m) => (m.id === messageId ? fn(m) : m)),
      }));
    const abort = new AbortController();
    running.current = { abort, requestId };
    let terminal = false,
      timeout = false;
    const timer = setTimeout(() => {
      timeout = true;
      abort.abort();
    }, 130000);
    try {
      const requestBody=JSON.stringify({requestId,profileId:profile.id,modelId:profile.modelId,revision:profile.revision,messages:context,features,contextTokens:memory.contextTokens});
      const response = !LOCAL_MODE && (attachments.length||context.some(m=>m.images?.length)) ? await uploadChat('/api/chat',requestBody,abort.signal,setUploadProgress) : await fetch(LOCAL_MODE ? "/api/local/chat" : "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Chat-Request": "1" },
        body: requestBody,
        signal: abort.signal,
      });
      if (!response.ok) {
        let code = "provider_error";
        try {
          code = ((await response.json()) as { error?: string }).error ?? code;
        } catch {}
        throw new ChatError(code);
      }
      if (!response.body) throw new ChatError("disconnected");
      for await (const raw of sse(response.body, abort.signal)) {
        let event: ChatEvent;
        try {
          event = JSON.parse(raw);
          if (
            !event ||
            !["delta", "complete", "error", "sources"].includes(event.type) ||
            (event.type === "delta" && typeof event.text !== "string")
          )
            throw Error();
        } catch {
          throw new ChatError("malformed_stream");
        }
        if (event.type === "error") throw new ChatError(event.code);
        patch((m) => applyEvent(m, event));
        if (event.type === "complete") {
          terminal = true;
          break;
        }
      }
      if (!terminal) throw new ChatError("disconnected");
      if(!retry)setAttachments([]);
    } catch (e) {
      const code = timeout
        ? "timeout"
        : abort.signal.aborted
          ? "cancelled"
          : e instanceof ChatError
            ? e.code
            : e instanceof Error && ["upload_failed","timeout","cancelled"].includes(e.message)?e.message:"disconnected";
      patch((m) => ({
        ...m,
        state: code === "cancelled" ? "cancelled" : "failed",
        error: code,
      }));
      if (!retry) update(id, (t) => ({ ...t, draft: t.draft || draft }));
    } finally {
      clearTimeout(timer);
      running.current = null;
      lock.current = false;
      setBusy(false);setUploadProgress(null);
    }
  }
  return {
    attachments,setAttachments,uploadProgress,sendError,
    threads,
    ready, storageError, saving,
    retryStorage: () => ready ? persist(true) : void load(),
    workspace: {threads,threadId,blankDraft} as Workspace,
    importWorkspace: (incoming: Workspace) => {
      if(!ready || busy) return;
      const w=mergeImport(snapshot.current,incoming); setThreads(w.threads);
    },
    rename: (id: string, title: string) => { if(!busy && title.trim()) update(id,t=>({...t,title:title.trim().slice(0,200)})); },
    remove: (id: string) => { if(busy)return;setThreads(ts=>ts.filter(t=>t.id!==id));if(threadId===id)setThreadId(null); },
    thread,
    threadId,
    setThreadId,
    draft,
    setDraft,
    busy,
    send,
    stop,
    newChat: () => {
      if (busy || !ready) return false;
      if(attachments.length && !window.confirm("Discard prepared attachments and start a new chat? Your text draft stays in history."))return false;
      setAttachments([]);
      if (!threadId && blankDraft.trim()) setThreads(ts=>[...ts,{id:crypto.randomUUID(),title:blankDraft.slice(0,48),draft:blankDraft,messages:[],createdAt:Date.now(),updatedAt:Date.now()}]);
      setThreadId(null);
      setBlankDraft("");
      return true;
    },
  };
}
