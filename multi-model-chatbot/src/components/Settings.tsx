import { LOCAL_MODE } from "../localMode";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  UserRound,
  Database,
  Globe,
  Moon,
  Type,
  SlidersHorizontal,
  Mic,
  Volume2,
  Info,
  CircleHelp,
  ChevronRight,
  ShieldCheck,
  Cpu,
  Check,
  type LucideIcon,
} from "lucide-react";
export type SettingsDetail =
  | "Account settings"
  | "Data controls"
  | "Language"
  | "Appearance"
  | "Font size"
  | "Personalization"
  | "Local runtime"
  | "AI providers"
  | "About this app"
  | "Help & feedback";
function Row({
  icon: Icon,
  label,
  value,
  onClick,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  value?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button className="settings-row" onClick={onClick} disabled={disabled}>
      <Icon size={21} />
      <span>{label}</span>
      {value && <small>{value}</small>}
      {!disabled && <ChevronRight size={17} className="chevron" />}
    </button>
  );
}
export default function Settings({
  onBack,
  detail,
  setDetail,
  fontSize,
  setFontSize,
  providerContent,
  dataContent,
  localContent,
  memoryContent,
}: {
  providerContent?: ReactNode;
  dataContent?: ReactNode;
  localContent?: ReactNode;
  memoryContent?: ReactNode;
  onBack: () => void;
  detail: SettingsDetail | null;
  setDetail: (d: SettingsDetail | null) => void;
  fontSize: string;
  setFontSize: (s: string) => void;
}) {
  const row = (icon: LucideIcon, label: SettingsDetail, value?: string) => (
    <Row
      icon={icon}
      label={label}
      value={value}
      onClick={() => setDetail(label)}
    />
  );
  return (
    <section className="settings-page">
      <header className="settings-heading">
        <button
          className="icon-button back-button"
          aria-label={detail ? "Back to settings" : "Back to chat"}
          onClick={() => (detail ? setDetail(null) : onBack())}
        >
          <ArrowLeft size={21} />
        </button>
        <div>
          <p className="eyebrow">YOUR WORKSPACE</p>
          <h1>{detail ?? "Settings"}</h1>
        </div>
      </header>
      {!detail ? (
        <div className="settings-body">
          <section>
            <h2>Profile</h2>
            <div className="settings-group">
              {row(UserRound, "Account settings")}
              {row(Database, "Data controls")}
            </div>
          </section>
          <section>
            <h2>App</h2>
            <div className="settings-group">
              {row(Globe, "Language", "English")}
              {row(Moon, "Appearance", "Dark")}
              {row(Type, "Font size", fontSize)}
              {row(SlidersHorizontal, "Personalization")}
            </div>
          </section>
          <section>
            <h2>Models</h2>
            <div className="settings-group">
              {row(Cpu, "AI providers", "Manage")}
              {row(Cpu, "Local runtime", "Ollama")}
            </div>
          </section>
          <section>
            <h2>
              Audio <span className="section-note">Browser dependent</span>
            </h2>
            <div className="settings-group">
              <Row icon={Mic} label="Main language" value="English" disabled />
              <Row icon={Volume2} label="Voice" value="Unavailable" disabled />
            </div>
            <p className="settings-hint">
              Use the composer microphone to request voice input where supported; audio may be processed by your browser’s cloud service. Read aloud uses an installed on-device voice. Stop voice mutes playback. Cloud input is disabled in the offline companion.
            </p>
          </section>
          <section>
            <h2>About & support</h2>
            <div className="settings-group">
              {row(Info, "About this app", "0.9.0")}
              {row(CircleHelp, "Help & feedback")}
            </div>
          </section>
          <p className="settings-footer">
            <ShieldCheck size={14} />
            Send contacts your selected chat provider.
          </p>
        </div>
      ) : (
        <div className="detail-content">
          {detail === "Font size" ? (
            <>
              <p>Choose a comfortable reading size for your conversations.</p>
              <div className="settings-group">
                {["Default", "Large"].map((size) => (
                  <button
                    key={size}
                    className="settings-row"
                    onClick={() => setFontSize(size)}
                    aria-pressed={fontSize === size}
                  >
                    <Type size={21} />
                    <span>{size}</span>
                    {fontSize === size && <Check size={20} />}
                  </button>
                ))}
              </div>
              <div
                className={
                  "type-preview " + (fontSize === "Large" ? "large" : "")
                }
              >
                A little space for big ideas.
              </div>
              <p className="settings-hint">Applies to this session.</p>
            </>
          ) : detail === "Appearance" ? (
            <>
              <p>A calm, dark canvas inspired by your reference screens.</p>
              <div className="appearance-swatch">
                <div />
                <span>Dark</span>
                <Check size={18} />
              </div>
              <p className="settings-hint">
                Additional themes are not available in this milestone.
              </p>
            </>
          ) : detail === "Account settings" ? (
            <>
              <div className="account-card">
                <span className="avatar big">U</span>
                <h2>Ujjwal</h2>
                <p>Workspace profile</p>
              </div>
              {LOCAL_MODE ? <p>Local browser profile. No sign-in or cloud account is used.</p> : <><p>Hosted provider profiles use ChatGPT sign-in.</p><p>Manage your signed-in session under AI providers. Sign-in identifies you; it does not supply a free model API key.</p></>}
            </>
          ) : detail === "Data controls" ? (
            dataContent
          ) : detail === "Language" ? (
            <>
              <div className="settings-group">
                <div className="settings-row">
                  <Globe size={21} />
                  <span>English</span>
                  <Check size={20} />
                </div>
              </div>
              <p>Additional interface languages are not available yet.</p>
            </>
          ) : detail === "Local runtime" ? localContent : detail === "AI providers" ? (
            (providerContent ?? (
              <>
                <Cpu size={32} />
                <h2>One space. More possibilities.</h2>
                <p>
                  Cloud providers and local models will appear here once
                  integrations are added. No provider or model is currently
                  connected.
                </p>
                <div className="settings-group">
                  {["Cloud providers", "Custom endpoints", "Local models"].map(
                    (x) => (
                      <Row
                        key={x}
                        icon={Cpu}
                        label={x}
                        value="Unavailable"
                        disabled
                      />
                    ),
                  )}
                </div>
                <p className="settings-hint">
                  Please do not enter API keys into this preview.
                </p>
              </>
            ))
          ) : detail === "Personalization" ? (
            memoryContent
          ) : detail === "Help & feedback" ? (
            <>
              <CircleHelp size={32} />
              <h2>A quick look around</h2>
              <ul className="help-list">
                <li>
                  Open the history panel to browse or search saved conversations.
                </li>
                <li>
                  Use New chat to start fresh while keeping previous drafts in history.
                </li>
                <li>
                  Type in the composer to preview writing. Choose a provider,
                  then Send. Stop cancels generation.
                </li>
                <li>Change Font size in settings to adjust message text.</li>
                <li>Sending shares conversation text and prepared attachments with the selected cloud provider. Selecting a provider alone sends nothing. Think uses supported reasoning settings without displaying hidden reasoning. Search uses configured OpenRouter web search and may incur charges.</li>
                <li>Cloud chat, Search and speech input require internet access. Voice requests explicit microphone permission. Attachment content is included only after preparation; PDF and Office parsing are unavailable.</li>
              </ul>
              <p>
                To report an issue, describe it in your ChatGPT project
                conversation. Include the screen and steps that caused it.
              </p>
            </>
          ) : (
            <>
              <span className="about-mark">✳</span>
              <h2>Multi Model</h2>
              <p>A quiet place to think, explore, and create.</p>
              <div className="info-line">
                <span>Version</span>
                <strong>0.9.0</strong>
              </div>
              <div className="info-line">
                <span>AI connection</span>
                <strong>Configured per profile</strong>
              </div>
              <p>
                Built around your mobile UI references. M5 preserves local history and supports streaming
                text chat with configured profiles. Conversations stay on this device.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
