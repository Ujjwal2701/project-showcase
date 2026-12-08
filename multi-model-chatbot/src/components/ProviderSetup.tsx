import { useState, type FormEvent } from "react";
import { errors, type Profile } from "../../shared/chat";
import {
  registry,
  modelsOf,
  providerOf,
  capabilities,
  type ProviderId,
} from "../../shared/registry";
function Editor({
  profile,
  initialProvider = "openai",
  busy,
  save,
  cancel,
}: {
  profile: Profile | null;
  initialProvider?: ProviderId;
  busy: boolean;
  save: (data: unknown) => Promise<boolean>;
  cancel: () => void;
}) {
  const [provider, setProvider] = useState<ProviderId>(
    profile ? providerOf(profile) : initialProvider,
  );
  const [model, setModel] = useState(profile?.modelId ?? "");
  const [additionalModels,setAdditionalModels] = useState(profile ? modelsOf(profile).filter(m=>m.modelId!==profile.modelId).map(m=>m.modelId).join("\n") : "");
  const initial = profile ? capabilities(profile) : null;
  const [temp, setTemp] = useState(initial?.temperature ?? false),
    [topP, setTopP] = useState(initial?.topP ?? false),
    [limit, setLimit] = useState<string>(initial?.outputLimit ?? "none");
  const [text, setText] = useState(initial?.text ?? true),
    [stream, setStream] = useState(initial?.stream ?? true);
  const [images,setImages]=useState(initial?.images??false), [reasoning,setReasoning]=useState(initial?.reasoning??"none"), [search,setSearch]=useState(initial?.search??false);
  const entry = registry.find((r) => r.id === provider)!;
  function reset() {
    setImages(false);setReasoning("none");setSearch(false);
    setTemp(false);
    setTopP(false);
    setLimit("none");
  }
  const output = provider === "anthropic" ? "max_tokens" : limit;
  const fields =
    provider === "gemini"
      ? ["maxOutputTokens"]
      : provider === "openai" || provider === "groq"
        ? ["max_completion_tokens"]
        : provider === "custom"
          ? ["max_tokens", "max_completion_tokens"]
          : ["max_tokens"];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form),
      key = String(f.get("key") ?? "");
    const primary = {
      name: f.get("name"),
      provider,
      adapter: entry.adapter,
      baseUrl: provider === "custom" ? f.get("baseUrl") : entry.base,
      modelId: model,
      temperature: Number(f.get("temperature") ?? 0.7),
      topP: Number(f.get("topP") ?? 1),
      maxTokens: Number(f.get("maxTokens") ?? 1024),
      capabilities: {
        images, reasoning, search,
        modelId: model,
        text,
        stream,
        temperature: temp,
        topP,
        outputLimit: output,
        source: "manual",
      },
      revision: profile?.revision,
      keyAction: key ? "replace" : f.get("remove") ? "remove" : "keep",
      ...(key ? { key } : {}),
    };
    const ids = [...new Set(additionalModels.split(/[,\n]/).map(s=>s.trim()).filter(s=>s && s!==model.trim()))];
    const models = [primary, ...ids.map(modelId=>{
      const existing=profile && modelsOf(profile).find(m=>m.modelId===modelId);
      return existing && providerOf(profile!)===provider ? existing : {modelId,temperature:0.7,topP:1,maxTokens:1024,capabilities:capabilities({modelId,provider,baseUrl:entry.base})};
    })].map(m=>({modelId:m.modelId,capabilities:m.capabilities,temperature:m.temperature,topP:m.topP,maxTokens:m.maxTokens}));
    const result = await save({...primary,models});
    (form.elements.namedItem("key") as HTMLInputElement).value = "";
    if (result) cancel();
  }
  return (
    <form onSubmit={submit} className="provider-form">
      <h2>{profile ? "Edit" : "Add"} provider</h2>
      <label>
        Profile name
        <input
          name="name"
          defaultValue={profile?.name}
          required
          maxLength={80}
        />
      </label>
      <label>
        Provider
        <select
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value as ProviderId);
            setModel("");
            reset();
          }}
        >
          {registry.map((r) => (
            <option value={r.id} key={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <p>Protocol: {entry.adapter}</p>
      {provider === "custom" ? (
        <label>
          Custom HTTPS base URL
          <input
            name="baseUrl"
            type="url"
            defaultValue={profile?.baseUrl}
            required
          />
          <small>
            Must be approved in the server CUSTOM_PROVIDER_BASE_URLS allowlist.
            Literal IPs, reserved local names and redirects are blocked. Only administrator-controlled public DNS names may be approved; arbitrary DNS targets are not safe.
          </small>
        </label>
      ) : (
        <p>{entry.base}</p>
      )}
      <label>
        Default model ID (manual)
        <input
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            reset();
          }}
          required
          maxLength={200}
          pattern={provider === "gemini" ? "[a-zA-Z0-9._-]+" : undefined}
        />
      </label>
      <label>Additional model IDs (one per line, up to 30 total)
        <textarea value={additionalModels} onChange={e=>setAdditionalModels(e.target.value)} rows={4} maxLength={6000} placeholder="model-id-2" />
      </label>
      <p>All models share this provider’s API key. Settings below apply to the default model. Additional models start with conservative settings; make one the default to edit its capabilities.</p>
      <fieldset>
        <legend>Capabilities for this exact model</legend>
        <p>
          Optional parameters default off. Enable only after checking this
          model’s official documentation. Changing model resets optional
          capabilities. Images, reasoning and web search require the supported profile options below; voice depends on browser support.
        </p>
        <label>
          <input
            type="checkbox"
            checked={text}
            onChange={(e) => setText(e.target.checked)}
          />
          Text output
        </label>
        <label>
          <input
            type="checkbox"
            checked={stream}
            onChange={(e) => setStream(e.target.checked)}
          />
          Streaming
        </label>
        <label>
          <input
            type="checkbox"
            checked={temp}
            onChange={(e) => {
              setTemp(e.target.checked);
              if (provider === "anthropic") setTopP(false);
            }}
          />
          Temperature supported
        </label>
        <label>
          Temperature
          <input
            name="temperature"
            type="number"
            min="0"
            max={provider === "anthropic" ? 1 : 2}
            step="0.1"
            disabled={!temp}
            defaultValue={profile?.temperature ?? 0.7}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={topP}
            onChange={(e) => {
              setTopP(e.target.checked);
              if (provider === "anthropic") setTemp(false);
            }}
          />
          Top P supported
        </label>
        <label>
          Top P
          <input
            name="topP"
            type="number"
            min="0.01"
            max="1"
            step="0.01"
            disabled={!topP}
            defaultValue={profile?.topP ?? 1}
          />
        </label>
        <label>
          Output limit parameter
          <select
            value={output}
            disabled={provider === "anthropic"}
            onChange={(e) => setLimit(e.target.value)}
          >
            {provider !== "anthropic" && (
              <option value="none">Not verified — omit</option>
            )}
            {fields.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Maximum output tokens
          <input
            name="maxTokens"
            type="number"
            min="1"
            max="32768"
            disabled={output === "none"}
            defaultValue={profile?.maxTokens ?? 1024}
          />
        </label>
        <p>Enable only after checking this exact model’s documentation. These declarations are not live verification.</p>
        <label><input type="checkbox" checked={images} disabled={!['openai','openrouter'].includes(provider)} onChange={e=>setImages(e.target.checked)}/> Image input (OpenAI/OpenRouter vision models only)</label>
        <label>Think effort supported by this exact OpenAI model<select value={reasoning} disabled={provider!=='openai'} onChange={e=>setReasoning(e.target.value as typeof reasoning)}>{['none','low','medium','high'].map(v=><option key={v}>{v}</option>)}</select></label>
        <label><input type="checkbox" checked={search} disabled={provider!=='openrouter'} onChange={e=>setSearch(e.target.checked)}/> OpenRouter web search via Exa (cloud processing; additional provider charges may apply)</label>
      </fieldset>
      <label>
        {profile?.hasKey
          ? "Replacement credential (blank keeps existing)"
          : "Credential"}
        <input
          name="key"
          type="password"
          autoComplete="new-password"
          maxLength={4096}
        />
      </label>
      {profile?.hasKey && (
        <label>
          <input name="remove" type="checkbox" />
          Remove credential
        </label>
      )}
      <p>
        Changing endpoint requires replacing or removing the stored credential.
      </p>
      <button className="secondary-button" disabled={busy}>
        Save profile
      </button>
      <button
        className="secondary-button"
        type="button"
        disabled={busy}
        onClick={cancel}
      >
        Cancel
      </button>
    </form>
  );
}
export default function ProviderSetup({
  profiles,
  refresh,
  authState,
}: {
  authState: "loading" | "signed-in" | "signed-out" | "error";
  profiles: Profile[];
  refresh: () => Promise<void>;
}) {
  const [initialProvider,setInitialProvider]=useState<ProviderId>("openai");
  const [edit, setEdit] = useState<Profile | null | undefined>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function action(url: string, method: string, data: unknown) {
    setBusy(true);
    try {
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", "X-Chat-Request": "1" },
        body: JSON.stringify(data),
      });
      const v = (await r.json()) as { error?: string; message?: string };
      if (!r.ok) throw Error(v.error);
      setMessage(v.message ?? "Saved.");
      await refresh();
      return true;
    } catch (e) {
      setMessage(
        errors[(e as Error).message] ?? "Could not complete the request.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="provider-setup">
      <p>{authState === 'signed-in' ? 'Signed in with ChatGPT' : authState === 'loading' ? 'Checking sign-in…' : authState === 'error' ? 'Could not check your session. Check your connection and retry.' : 'Sign in to save your provider keys securely.'}</p>
      {authState === 'signed-out' && <a href="/signin-with-chatgpt?return_to=%2F%3Fsettings%3Dproviders" target="_top">Sign in with ChatGPT</a>}
      {authState === 'error' && <button className="secondary-button" onClick={()=>void refresh().catch(()=>setMessage('Session check failed. Try again when online.'))}>Retry session check</button>}
      <p role="status">{message}</p>
      {edit !== undefined ? (
        <Editor
          key={edit?.id ?? "new"}
          profile={edit}
          initialProvider={initialProvider}
          busy={busy}
          cancel={() => setEdit(undefined)}
          save={(data) =>
            action(
              "/api/providers" + (edit?.id ? "/" + edit.id : ""),
              edit ? "PUT" : "POST",
              data,
            )
          }
        />
      ) : (
        <div className="conversation-actions"><button className="secondary-button" onClick={() => {setInitialProvider("openai");setEdit(null);}}>Add provider</button>
        <button className="secondary-button" onClick={() => {setInitialProvider("custom");setEdit(null);}}>Add custom provider</button></div>
      )}
      {profiles.map((p) => (
        <section className="provider-card" key={p.id}>
          <h2>{p.name}</h2>
          <p>
            {providerOf(p)} · {modelsOf(p).map(m=>m.modelId).join(", ")}
          </p>
          <p>{p.hasKey ? "•••••••• · Credential saved" : "No credential"}</p>
          <p>
            Capabilities: {capabilities(p).source}; live generation not verified
          </p>
          <button disabled={busy} onClick={() => setEdit(p)}>
            Edit
          </button>
          <button
            disabled={busy || !p.hasKey}
            onClick={() =>
              action("/api/providers/" + p.id + "/test", "POST", {})
            }
          >
            Test model catalog
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("Delete this provider and credential?"))
                void action("/api/providers/" + p.id, "DELETE", {
                  revision: p.revision,
                });
            }}
          >
            Delete
          </button>
        </section>
      ))}
      <details><summary>Compatibility and verification</summary>
      <p>
        Supported means implemented for this text protocol, not universal model
        compatibility. All nine entries: mocked contract tests passed; live
        tests not tested (no keys). Passed live: none. Failed live: none
        recorded. Custom endpoints additionally need server approval.
      </p>
      <ul>
        {registry.map((r) => (
          <li key={r.id}>
            {r.name} — {r.adapter};{" "}
            {r.id === "custom" ? "conditional support" : "supported"}; live not
            tested
          </li>
        ))}
      </ul></details>
    </div>
  );
}
