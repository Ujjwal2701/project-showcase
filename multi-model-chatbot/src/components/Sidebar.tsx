import { historyGroups, type Thread } from "../storage/history";
import { useState } from "react";
import {
  Search,
  SquarePen,
  Settings,
  ChevronDown,
  PanelLeftClose,
  MessageCircle,
  Sparkles,
} from "lucide-react";

export default function Sidebar({
  active,
  busy = false,
  onSelect,
  onNew,
  onSettings,
  onClose,
  liveThreads = [],
  onLive,
}: {
  busy?: boolean;
  liveThreads?: Thread[];
  onLive?: (id: string) => void;
  active: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSettings: () => void;
  onClose?: () => void;
}) {
  const [query, setQuery] = useState("");
  return (
    <aside className="sidebar" aria-label="Conversation history">
      <div className="sidebar-top">
        <a
          className="brand"
          href="#chat"
          onClick={(e) => {
            e.preventDefault();
            if(!busy) onNew();
          }}
        >
          <span className="brand-symbol">
            <Sparkles size={20} />
          </span>
          multi model<span className="brand-dot">.</span>
        </a>
        {onClose && (
          <button
            className="icon-button"
            aria-label="Close history"
            onClick={onClose}
          >
            <PanelLeftClose size={19} />
          </button>
        )}
      </div>
      <button className="new-chat" disabled={busy} onClick={onNew}>
        <SquarePen size={18} />
        <span>New chat</span>
        <span className="shortcut" aria-hidden="true">
          ＋
        </span>
      </button>
      <label className="history-search">
        <Search size={17} />
        <input
          aria-label="Search conversations"
          placeholder="Search conversations"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="history-list">
        {historyGroups(liveThreads, query).map(([group,rows]) => <section className="history-group" key={group}><h3>{group}</h3>{rows.map(t=><button className="history-item" disabled={busy} key={t.id} onClick={()=>onLive?.(t.id)}><MessageCircle size={16}/><span>{t.title || 'Untitled conversation'}{!t.messages.length?' · Draft':''}</span></button>)}</section>)}
        {!historyGroups(liveThreads,query).length && <p className="empty-search">{query?'No saved conversations match.':'Your saved conversations will appear here.'}</p>}
      </div>
      <div className="sidebar-foot">
        <div className="local-note">
          <span className="status-dot" />
          Local history
        </div>
        <button className="profile-button" onClick={onSettings}>
          <span className="avatar">U</span>
          <span className="profile-copy">
            <strong>Ujjwal</strong>
            <small>Personal workspace</small>
          </span>
          <Settings size={18} />
        </button>
        <span className="sidebar-bottom">
          A little space for big ideas <ChevronDown size={12} />
        </span>
      </div>
    </aside>
  );
}
