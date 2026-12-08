import Attachments from "./components/Attachments";
import useVoice from "./hooks/useVoice";
import {providerOf,modelsOf,selectModel} from "../shared/registry";
import { LOCAL_MODE } from "./localMode";
import LocalRuntime from "./components/LocalRuntime";
import DataControls, { downloadHistory } from "./components/DataControls";
import { capabilities } from "../shared/registry";
import useChat from "./hooks/useChat";
import ProviderSetup from "./components/ProviderSetup";
import Markdown from "./components/Markdown";
import { errors, type Profile } from "../shared/chat";
import { useRef, useState, useEffect } from "react";
import {
  PanelLeft,
  SquarePen,
  VolumeX,
  ChevronDown,
  Plus,
  ArrowUp,
  AudioLines,
  Globe,
  Atom,
  Sparkles,
  ArrowUpRight,
  X,
  Check,
  type LucideIcon,
} from "lucide-react";
import Sidebar from "./components/Sidebar";
import Modal from "./components/Modal";
import Settings, { type SettingsDetail } from "./components/Settings";
import {supportsThink,supportsSearch} from "../shared/multimodal";
import MemoryControls from "./components/MemoryControls";
import useMemory from "./hooks/useMemory";
function Suggestion({
  icon: Icon,
  title,
  description,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button className="suggestion" onClick={onClick}>
      <span className="suggestion-icon">
        <Icon size={19} />
      </span>
      <strong>{title}</strong>
      <span>{description}</span>
      <ArrowUpRight size={15} className="suggestion-arrow" />
    </button>
  );
}
export default function App() {
  const [page, setPage] = useState<"chat" | "settings">("chat");
  const [detail, setDetail] = useState<SettingsDetail | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const memory = useMemory();
  const chat = useChat(memory.value, memory.ready);
  const { draft, setDraft } = chat;
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [modelId,setModelId] = useState<string|null>(null);
  const [authState,setAuthState] = useState<"loading"|"signed-in"|"signed-out"|"error">("loading");
  const savedProfile = profiles.find((p) => p.id === profileId);
  const selected = savedProfile ? selectModel(savedProfile,modelId ?? savedProfile.modelId) : undefined;
  const [online,setOnline]=useState(true),[think,setThink]=useState(false),[search,setSearch]=useState(false),[showAttachments,setShowAttachments]=useState(false);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);update();window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  useEffect(()=>{setThink(false);setSearch(false);},[profileId,modelId]);
  const voice=useVoice(online,text=>setDraft((draft+' '+text).trim().slice(0,10000)));
  const canThink=!LOCAL_MODE&&online&&selected&&supportsThink(selected);
  const canSearch=!LOCAL_MODE&&online&&selected&&supportsSearch(selected);
  const canImage=!LOCAL_MODE&&selected&&['openai','openrouter'].includes(providerOf(selected))&&capabilities(selected).images;

  async function refresh() {
    try {
      const r = await fetch("/api/providers", {cache:"no-store"});
      if (r.ok) {setProfiles((await r.json()) as Profile[]);setAuthState("signed-in");}
      else {setAuthState(r.status===401?"signed-out":"error");if(r.status===401)setProfiles([]);}
    } catch {setAuthState("error");}
  }
  useEffect(() => {
    void refresh();
    if(new URLSearchParams(window.location.search).get('settings')==='providers'){setPage('settings');setDetail('AI providers');}
  }, []);
  const [drawer, setDrawer] = useState(false);
  const [models, setModels] = useState(false);
  const [fontSize, setFontSize] = useState("Default");
  const [notice, setNotice] = useState("");
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  function closeDrawer() {
    setDrawer(false);
    menuRef.current?.focus();
  }
  function newChat() {
    if (chat.busy) return;
    voice.stop();
    if (!chat.newChat()) return;
    setActive(null);
    setPage("chat");
    setDetail(null);
    closeDrawer();
    setNotice("New chat ready.");
  }
  function openSettings() {
    voice.stop();
    setPage("settings");
    setDetail(null);
    closeDrawer();
  }
  function selectChat(id: string) {
    if (chat.busy) return;
    voice.stop();
    setActive(id);
    setPage("chat");
    setDetail(null);
    closeDrawer();
  }
  useEffect(() => {
    if (drawer) drawerRef.current?.showModal();
    else drawerRef.current?.close();
  }, [drawer]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 2400);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    const el = composerRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 160) + "px";
    }
  }, [draft, page]);
  function insertPrompt(text: string) {
    setDraft(text);
    composerRef.current?.focus();
  }
  const sidebarProps = {
    active,
    busy: chat.busy,
    onSelect: selectChat,
    onNew: newChat,
    onSettings: openSettings,
    liveThreads: chat.threads,
    onLive: (id: string) => {
      if (chat.busy) return;
      voice.stop();
      if(chat.attachments.length&&!window.confirm("Discard prepared attachments before switching chats?"))return;
      chat.setAttachments([]);
      chat.setThreadId(id);
      setActive(null);
      setPage("chat");
      closeDrawer();
    },
  };
  return (
    <div className={"app " + (fontSize === "Large" ? "large-type" : "")}>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <div className="desktop-sidebar">
        <Sidebar {...sidebarProps} />
      </div>
      <dialog
        ref={drawerRef}
        className="drawer"
        aria-label="Conversation history"
        onCancel={(e) => {
          e.preventDefault();
          closeDrawer();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDrawer();
        }}
      >
        <Sidebar {...sidebarProps} onClose={closeDrawer} />
      </dialog>
      <main id="main" tabIndex={-1}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuRef}
              className="icon-button mobile-menu"
              aria-label="Open history"
              onClick={() => setDrawer(true)}
            >
              <PanelLeft size={22} />
            </button>
            <button
              className="model-trigger"
              onClick={() => setModels(true)}
              aria-haspopup="dialog"
            >
              <span>{selected?.name ?? "Choose model"}</span>
              <ChevronDown size={16} />
            </button>
            
          </div>
          <div className="topbar-actions">
            <span className="connection-state">
              <span className="status-dot" />
              {selected?.modelId ?? "No model selected"}
            </span>
            <button
              className="icon-button"
              disabled={!voice.active}
              onClick={voice.stop}
              aria-label="Stop voice and mute playback"
              title="Stop microphone and speech playback"
            >
              <VolumeX size={21} />
            </button>
            <button
              className="icon-button"
              onClick={newChat}
              disabled={chat.busy || !chat.ready}
              aria-label="New chat"
              title="New chat"
            >
              <SquarePen size={21} />
            </button>
          </div>
        </header>
        {(chat.storageError || chat.saving) && <div className="storage-status" role="status">
          {chat.storageError ? <><span>{chat.storageError} Current session is kept in memory.</span><button onClick={chat.retryStorage}>Retry storage</button><button onClick={()=>{try{downloadHistory(chat.workspace);}catch(e){setNotice((e as Error).message);}}}>Export backup</button></> : !chat.ready ? 'Loading local history…' : chat.saving ? 'Saving on this device…' : 'Saved on this device'}
        </div>}
        {page === "settings" ? (
          <Settings
            onBack={() => setPage("chat")}
            detail={detail}
            setDetail={setDetail}
            fontSize={fontSize}
            setFontSize={setFontSize}
            dataContent={<DataControls workspace={chat.workspace} onImport={chat.importWorkspace} disabled={!chat.ready || chat.busy} />}
            memoryContent={<MemoryControls memory={memory} disabled={chat.busy} />}
            localContent={<LocalRuntime refresh={refresh} />}
            providerContent={LOCAL_MODE ? <LocalRuntime refresh={refresh} /> : <ProviderSetup profiles={profiles} refresh={refresh} authState={authState} />}
          />
        ) : (
          <div className="chat-page">
            <div
              className={
                "chat-scroll " +
                (!chat.thread ? "welcome-scroll" : "")
              }
            >
              {chat.thread ? (
                <article className="conversation">
                  <p className="conversation-label">
                    Saved on this device · No cloud sync
                  </p>
                  <h1>{chat.thread.title}</h1>
                  <div className="conversation-actions">
                    <button className="secondary-button" disabled={chat.busy||!memory.ready} onClick={()=>{memory.capture(chat.thread!);setPage("settings");setDetail("Personalization");}}>Save to memory</button>
                    <button className="secondary-button" disabled={chat.busy} onClick={()=>{const name=window.prompt('Conversation name',chat.thread!.title);if(name!==null)chat.rename(chat.thread!.id,name);}}>Rename</button>
                    <button className="secondary-button" onClick={()=>{try{downloadHistory({threads:[chat.thread!],threadId:chat.thread!.id,blankDraft:''});}catch(e){setNotice((e as Error).message);}}}>Export</button>
                    <button className="secondary-button" disabled={chat.busy} onClick={()=>{if(window.confirm('Delete this conversation and its draft from this browser? Export it first if you need a backup.'))chat.remove(chat.thread!.id);}}>Delete</button>
                  </div>
                  {chat.thread.messages.map((m, i) => (
                    <div className={"message " + m.role} key={m.id}>
                      <div>
                        <p className="message-author">
                          {m.role === "user"
                            ? "You"
                            : (m.provenance?.profileName ?? m.model)}{" "}
                          · {m.state}
                          {m.provenance && (
                            <small className="provenance">
                              {m.provenance.provider} · {m.provenance.modelId} ·
                              profile revision {m.provenance.revision}
                            </small>
                          )}
                        </p>
                        <Markdown text={m.text} />
                        {m.attachmentNames?.length ? <p>Request attachment content: {m.attachmentNames.join(', ')}. Prepared content was included in the submitted request; provider processing is not independently verified.</p>:null}
                        {m.images?.map((src,j)=><img className="sent-image" key={j} src={src} alt="Image included in request"/>)}
                        {m.features?.search && <p>{m.sources?.length?'Search source links supplied by provider:':'Search requested; no source links returned yet. Do not treat this as verified search evidence.'}</p>}
                        {m.sources?.map(source=><p key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></p>)}
                        {m.role==='assistant'&&m.text&&<button className="secondary-button" disabled={!voice.outputAvailable} title="Requires an installed on-device speech voice" onClick={()=>voice.speak(m.text)}>Read aloud</button>}

                        {m.state === "queued" && (
                          <p role="status">Waiting for provider…</p>
                        )}
                        {m.error && (
                          <p role="status" className="chat-error">
                            {errors[m.error] ?? errors.provider_error}
                          </p>
                        )}
                        {i === chat.thread!.messages.length - 1 &&
                          ["failed", "cancelled"].includes(m.state) && (
                            <button
                              className="secondary-button"
                              disabled={
                                chat.busy ||
                                !profiles.find(
                                  (p) => p.id === m.profileId && p.hasKey,
                                )
                              }
                              onClick={() => {
                                const p = profiles.find(
                                  (p) => p.id === m.profileId,
                                );
                                if (p) {const retryProfile=selectModel(p,m.model ?? p.modelId);if(retryProfile)void chat.send(retryProfile,m);else setNotice("This model was removed. Add it back to the provider before retrying.");}
                              }}
                            >
                              Retry with this profile
                            </button>
                          )}
                      </div>
                    </div>
                  ))}
                </article>
              ) : (
                <div className="welcome">
                  <div className="welcome-symbol" aria-hidden="true">
                    <Sparkles size={38} strokeWidth={1.45} />
                  </div>
                  <h1>Whenever you’re ready.</h1>
                  <div className="suggestions">
                    <Suggestion
                      icon={Atom}
                      title="Understand something"
                      description="Make the complex feel simple"
                      onClick={() =>
                        insertPrompt("Explain a complex idea in a simple way.")
                      }
                    />
                    <Suggestion
                      icon={Sparkles}
                      title="Explore an idea"
                      description="See where curiosity takes you"
                      onClick={() =>
                        insertPrompt("Help me explore a new idea.")
                      }
                    />
                    <Suggestion
                      icon={SquarePen}
                      title="Create something"
                      description="Give your next idea a beginning"
                      onClick={() =>
                        insertPrompt("Help me turn my idea into a first draft.")
                      }
                    />
                  </div>

                </div>
              )}
            </div>
            <div className="composer-region">
              <form
                className="composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (selected && !chat.busy) {
                    setActive(null);
                    void chat.send(selected,undefined,{think:Boolean(think&&canThink),search:Boolean(search&&canSearch)});
                  }
                }}
              >
                {showAttachments&&<Attachments items={chat.attachments} setItems={chat.setAttachments} disabled={chat.busy} imagesAllowed={Boolean(canImage)}/>}
                <label htmlFor="message" className="sr-only">
                  Message draft
                </label>
                <textarea
                  id="message"
                  ref={composerRef}
                  placeholder="What’s on your mind?"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  disabled={!chat.ready}
                  rows={1}
                  maxLength={10000}
                  aria-label="Message draft"
                />
                <div className="composer-toolbar">
                  <div className="composer-tools">
                    <button
                      type="button"
                      className="tool-pill"
                      disabled={!canThink||chat.busy}
                      aria-pressed={think&&Boolean(canThink)}
                      onClick={()=>setThink(!think)}
                      title={canThink?"Higher reasoning effort; GPT-OSS uses standard reasoning when off":"Select Groq GPT-OSS 20B/120B or configure OpenAI reasoning; unavailable offline"}
                    >
                      <Atom size={16} />
                      Think
                    </button>
                    <button
                      type="button"
                      className="tool-pill"
                      disabled={!canSearch||chat.busy}
                      aria-pressed={search&&Boolean(canSearch)}
                      onClick={()=>{if(search)setSearch(false);else if(window.confirm("Enable provider web search? Query/context will be processed in the cloud and additional provider charges may apply."))setSearch(true);}}
                      title={canSearch?"Provider web search; Groq returns the answer after search finishes":"Select Groq GPT-OSS 20B/120B or configure OpenRouter search; unavailable offline"}
                    >
                      <Globe size={16} />
                      Search
                    </button>
                  </div>
                  <div className="composer-actions">
                    <button
                      type="button"
                      className="icon-button"
                      disabled={chat.busy}
                      onClick={()=>setShowAttachments(!showAttachments)}
                      aria-expanded={showAttachments}
                      aria-label="Manage attachments"
                      title="Prepare images or text files"
                    >
                      <Plus size={23} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={(!voice.inputAvailable&&!voice.active)}
                      onClick={()=>voice.active?voice.stop():void voice.start()}
                      aria-label={voice.active?"Stop voice":"Start voice input"}
                      title={voice.inputAvailable?"Microphone permission required; browser cloud processing may apply":"Speech recognition unsupported or offline; type your message"}
                    >
                      <AudioLines size={22} />
                    </button>
                    {chat.busy ? (
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={chat.stop}
                      >
                        Stop
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="send-button"
                        disabled={
                          !chat.ready ||
                          !selected?.hasKey ||
                          (!LOCAL_MODE&&!online) ||
                          (!draft.trim()&&!chat.attachments.length) ||
                          !capabilities(selected).text ||
                          !capabilities(selected).stream
                        }
                        aria-label="Send message"
                      >
                        <ArrowUp size={21} />
                      </button>
                    )}
                  </div>
                </div>
              </form>
              {chat.uploadProgress!==null&&<p role="status">Upload to gateway: {chat.uploadProgress}%{chat.uploadProgress===100?' · Waiting for provider; processing not yet confirmed.':''}</p>}
              {chat.sendError&&<p role="alert">{errors[chat.sendError]??chat.sendError}</p>}
              <p role="status">{voice.status}</p>
              {!online&&<p>{LOCAL_MODE?'External network offline. Local runtime remains available.':'Offline: cloud Send, voice input, Think and Search are disabled. Drafts remain local.'}</p>}

            </div>
          </div>
        )}
      </main>
      {models && (
        <Modal title="Choose a model" onClose={() => setModels(false)}>
          <p className="modal-description">
            Selecting alone sends nothing. Your next Send shares existing
            context with the selected provider. Missing credentials must be
            added in Settings.
          </p>
          {profiles.length === 0 && <p>{LOCAL_MODE ? "No installed models loaded. Check Local runtime in Settings." : "No saved profiles yet."}</p>}
          {profiles.flatMap(profile => modelsOf(profile).map(model => selectModel(profile,model.modelId)!)).map((p) => (
            <button
              key={p.id+":"+p.modelId}
              className="model-option"
              disabled={
                !p.hasKey ||
                chat.busy ||
                !capabilities(p).text ||
                !capabilities(p).stream
              }
              onClick={() => {
                setProfileId(p.id);
                setModelId(p.modelId);
                setModels(false);
              }}
            >
              <span>
                <strong>{p.name}</strong>
                <small>
                  {p.modelId} ·{" "}
                  {p.hasKey ? (LOCAL_MODE ? "Installed locally" : "Credential saved") : "No credential"}
                </small>
              </span>
              {p.id === profileId && p.modelId===selected?.modelId && <Check size={19} />}
            </button>
          ))}
          <button
            className="secondary-button full"
            onClick={() => {
              setModels(false);
              setPage("settings");
              setDetail("AI providers");
            }}
          >
            View provider settings
            <ArrowUpRight size={16} />
          </button>
        </Modal>
      )}
      <div className="toast-region" role="status" aria-live="polite">
        {notice && (
          <div className="toast">
            <Check size={16} />
            {notice}
            <button
              aria-label="Dismiss notification"
              onClick={() => setNotice("")}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
