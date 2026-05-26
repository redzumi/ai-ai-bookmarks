import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { manager, ManagerStatus, type Bookmark } from "./manager/Manager";
import {
  DEFAULT_AI_SETTINGS,
  sanitizeAIProviderSettings,
  type AIProviderSettings,
} from "./settings/ai";
import { aiClient } from "./utils/AIClient";
import { useBookmarkWorkspace } from "./hooks/useBookmarkWorkspace";
import { collectLeafBookmarks } from "./utils/bookmarkTree";
import { bookmarkChatAgent } from "./ai/BookmarkChatAgent";
import { bookmarkRefactorAgent } from "./ai/BookmarkRefactorAgent";
import {
  DEFAULT_REFACTOR_PREFERENCES,
  type AppliedRefactorRecord,
  type BookmarkNamingPreset,
  type BookmarkRefactorPlan,
  type BookmarkRefactorPreferences,
  type BookmarkRefactorScopeMode,
} from "./ai/bookmarkRefactor";
import { FolderSidebar } from "./components/FolderSidebar";
import { BookmarkList } from "./components/BookmarkList";
import { SettingsPanel } from "./components/SettingsPanel";
import fullLogo from "./assets/full-logo.svg";

import "./App.css";

type View = "bookmarks" | "chat" | "refactor" | "settings";
type AgentChatMessage = {
  id: string;
  role: "agent" | "user" | "system";
  content: string;
};

const scopeLabels: Record<BookmarkRefactorScopeMode, string> = {
  allBookmarks: "All bookmarks",
  currentFolder: "Current folder",
  selectedBookmarks: "Selected bookmarks",
};

const namingPresetLabels: Record<BookmarkNamingPreset, string> = {
  custom: "Custom",
  dev: "Dev",
  emoji: "Emoji",
  practical: "Practical",
  short: "Short",
};

const buildPathByBookmarkId = (tree: Bookmark[]) => {
  const pathByBookmarkId: Record<string, string> = {};

  const walk = (nodes: Bookmark[], trail: string[]) => {
    for (const node of nodes) {
      const nextTrail = node.folder ? [...trail, node.title || "Untitled"] : trail;

      if (!node.folder) {
        pathByBookmarkId[node.id] = trail.join(" / ");
      }

      if (node.children?.length) {
        walk(node.children as Bookmark[], nextTrail);
      }
    }
  };

  walk(tree, []);
  return pathByBookmarkId;
};

const countPlanFolderBookmarks = (
  folder: BookmarkRefactorPlan["folders"][number]
): number =>
  folder.bookmarkIds.length +
  (folder.children ?? []).reduce(
    (total, child) => total + countPlanFolderBookmarks(child),
    0
  );

const createChatMessage = (
  role: AgentChatMessage["role"],
  content: string
): AgentChatMessage => ({
  id: `${role}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`,
  role,
  content,
});

const messageRequestsRefactor = (message: string) =>
  /\b(organize|organise|refactor|sort|move|folder|folders|clean|cleanup|group|разлож|организ|рефактор|перемест|папк|сгрупп|почист)\b/i.test(
    message
  );

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const renderInlineMarkdown = (value: string) =>
  escapeHtml(value)
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer">$1</a>'
    )
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

const renderMarkdown = (value: string) => {
  const lines = value.split(/\r?\n/);
  const html: string[] = [];
  let listItems: string[] = [];

  const flushList = () => {
    if (listItems.length === 0) {
      return;
    }

    html.push(`<ul>${listItems.map((item) => `<li>${item}</li>`).join("")}</ul>`);
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      flushList();
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushList();
      const level = heading[1].length + 2;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const listItem = trimmed.match(/^[-*]\s+(.+)$/);
    if (listItem) {
      listItems.push(renderInlineMarkdown(listItem[1]));
      continue;
    }

    flushList();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  flushList();
  return html.join("");
};

function App() {
  const [status, setStatus] = useState(manager.status);
  const [view, setView] = useState<View>("bookmarks");
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [settings, setSettings] = useState<AIProviderSettings>(
    DEFAULT_AI_SETTINGS
  );
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedBookmarkIds, setSelectedBookmarkIds] = useState<Set<string>>(
    () => new Set()
  );
  const [refactorScopeMode, setRefactorScopeMode] =
    useState<BookmarkRefactorScopeMode>("currentFolder");
  const [refactorPreferences, setRefactorPreferences] =
    useState<BookmarkRefactorPreferences>(DEFAULT_REFACTOR_PREFERENCES);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<AgentChatMessage[]>([
    createChatMessage(
      "agent",
      "Ask me about the current bookmark workspace. I can summarize the selected scope, and refactoring lives in the AI Refactor tab."
    ),
  ]);
  const [activePlan, setActivePlan] = useState<BookmarkRefactorPlan | null>(null);
  const [lastApplyRecord, setLastApplyRecord] =
    useState<AppliedRefactorRecord | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isApplyingPlan, setIsApplyingPlan] = useState(false);
  const [isChatThinking, setIsChatThinking] = useState(false);

  const {
    activeNode,
    activeFolderId,
    activeSubfolderId,
    bookmarkTree,
    bookmarkIcons,
    currentBookmarks,
    folderPathIds,
    handleFolderChange,
    rootFolders,
    setBookmarkIcon,
    setActiveSubfolderId,
  } = useBookmarkWorkspace();

  const allLeafBookmarks = useMemo(
    () =>
      collectLeafBookmarks({
        id: "root",
        title: "All",
        folder: true,
        children: bookmarkTree,
      }),
    [bookmarkTree]
  );
  const pathByBookmarkId = useMemo(
    () => buildPathByBookmarkId(bookmarkTree),
    [bookmarkTree]
  );
  const selectedBookmarks = useMemo(
    () => allLeafBookmarks.filter((bookmark) => selectedBookmarkIds.has(bookmark.id)),
    [allLeafBookmarks, selectedBookmarkIds]
  );

  useEffect(() => {
    const handleStatusUpdate = (nextStatus: ManagerStatus) => {
      setStatus(nextStatus);
    };

    manager.on("statusUpdate", handleStatusUpdate);

    return () => {
      manager.off("statusUpdate", handleStatusUpdate);
    };
  }, []);

  useEffect(() => {
    void aiClient.getSettings().then(setSettings).catch(console.error);
  }, []);

  useEffect(() => {
    setSelectedBookmarkIds((current) => {
      const existingIds = new Set(allLeafBookmarks.map((bookmark) => bookmark.id));
      const next = new Set(
        [...current].filter((bookmarkId) => existingIds.has(bookmarkId))
      );

      return next.size === current.size ? current : next;
    });
  }, [allLeafBookmarks]);

  const nonFolderBookmarksCount = currentBookmarks.length;

  const handleViewChange = (nextView: View) => {
    setView(nextView);
    if (nextView !== "bookmarks") {
      setIsSidebarOpen(false);
    }
  };

  const handleFolderSelect = (folderId: string) => {
    handleFolderChange(folderId);
    setIsSidebarOpen(false);
  };

  const handleSubfolderSelect = (folderId: string | null) => {
    setActiveSubfolderId(folderId);
    setIsSidebarOpen(false);
  };

  const exportCurrentFolder = async () => {
    if (!activeNode) {
      setErrorMessage("There is nothing to export");
      return;
    }

    try {
      const json = await manager.exportBookmarksAsJson(activeNode);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const fileName = `${(activeNode.title || "bookmarks")
        .toLowerCase()
        .replace(/[^\p{L}0-9._-]+/gu, "-")
        .replace(/^-+|-+$/g, "") || "bookmarks"}.json`;

      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error(error);
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to export JSON"
      );
    }
  };

  const openImportPicker = () => {
    importInputRef.current?.click();
  };

  const handleImportFile = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    try {
      const raw = await file.text();
      await manager.importBookmarksFromJson(raw, activeNode?.id ?? undefined);
      setErrorMessage(null);
    } catch (error) {
      console.error(error);
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to import JSON"
      );
    }
  };

  const updateSetting = (key: keyof AIProviderSettings) => (
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    setSettings((current) => ({
      ...current,
      [key]: event.target.value,
    }));
  };

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSavingSettings(true);
    setErrorMessage(null);

    try {
      const nextSettings = sanitizeAIProviderSettings(settings);

      setSettings(nextSettings);
      await aiClient.saveSettings(nextSettings);
    } catch (error) {
      console.error(error);
      setErrorMessage("Failed to save settings");
    } finally {
      setIsSavingSettings(false);
    }
  };

  const toggleBookmarkSelection = (bookmarkId: string, selected: boolean) => {
    setSelectedBookmarkIds((current) => {
      const next = new Set(current);

      if (selected) {
        next.add(bookmarkId);
      } else {
        next.delete(bookmarkId);
      }

      return next;
    });
  };

  const updateRefactorPreference = (
    key: keyof BookmarkRefactorPreferences,
    value: string | boolean
  ) => {
    setRefactorPreferences((current) => ({
      ...current,
      [key]: value,
    }));
  };

  const getRefactorBookmarks = () => {
    if (refactorScopeMode === "allBookmarks") {
      return allLeafBookmarks;
    }

    if (refactorScopeMode === "selectedBookmarks") {
      return selectedBookmarks;
    }

    return currentBookmarks;
  };

  const createRefactorPlan = async (instructionOverride?: string) => {
    if (!activeNode?.id) {
      setErrorMessage("Select a folder before planning with AI");
      return;
    }

    const bookmarks = getRefactorBookmarks();

    if (bookmarks.length === 0) {
      setErrorMessage("There are no bookmarks in the selected AI scope");
      return;
    }

    setIsPlanning(true);
    setErrorMessage(null);
    setLastApplyRecord(null);

    try {
      const chatInstruction =
        instructionOverride?.trim() ||
        chatInput.trim() ||
        "Refactor these bookmarks into a useful two-level folder structure.";
      const plan = await bookmarkRefactorAgent.createPlan({
        bookmarks,
        chatInstruction,
        pathByBookmarkId,
        preferences: refactorPreferences,
        scope: {
          mode: refactorScopeMode,
          parentFolderId: activeNode.id,
          parentFolderTitle: activeNode.title || "Bookmarks",
          bookmarkIds: bookmarks.map((bookmark) => bookmark.id),
        },
      });

      setActivePlan(plan);
      setChatMessages((current) => [
        ...current,
        createChatMessage("agent", `${plan.summary} Review the future tree, then apply it when ready.`),
      ]);
    } catch (error) {
      console.error(error);
      setChatMessages((current) => [
        ...current,
        createChatMessage(
          "system",
          error instanceof Error ? error.message : "Failed to create AI plan"
        ),
      ]);
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create AI plan"
      );
    } finally {
      setIsPlanning(false);
    }
  };

  const sendAgentMessage = async () => {
    const message = chatInput.trim();

    if (!message || isChatThinking || isPlanning) {
      return;
    }

    setChatInput("");
    setView("chat");
    setChatMessages((current) => [
      ...current,
      createChatMessage("user", message),
    ]);
    setIsChatThinking(true);

    try {
      if (messageRequestsRefactor(message)) {
        await createRefactorPlan(message);
        setChatMessages((current) => [
          ...current,
          createChatMessage(
            "agent",
            "I prepared a pending refactor plan. Review the preview below or in AI Refactor, then approve it explicitly if it looks right."
          ),
        ]);
        return;
      }

      const response = await bookmarkChatAgent.reply({
        message,
        context: {
          allBookmarks: allLeafBookmarks,
          activeFolderTitle: activeNode?.title || "Bookmarks",
          currentScopeBookmarks: getRefactorBookmarks(),
          pathByBookmarkId,
          preferences: refactorPreferences,
          scope: {
            mode: refactorScopeMode,
            parentFolderId: activeNode?.id || rootFolders[0]?.id || "1",
            parentFolderTitle: activeNode?.title || "Bookmarks",
            bookmarkIds: getRefactorBookmarks().map((bookmark) => bookmark.id),
          },
          scopeMode: refactorScopeMode,
          selectedCount: selectedBookmarkIds.size,
        },
      });

      if (response.kind === "refactor_plan") {
        setActivePlan(response.plan);
        setChatMessages((current) => [
          ...current,
          createChatMessage("agent", response.content),
        ]);
      } else {
        setChatMessages((current) => [
          ...current,
          createChatMessage("agent", response.content),
        ]);
      }
    } catch (error) {
      console.error(error);
      setChatMessages((current) => [
        ...current,
        createChatMessage(
          "system",
          error instanceof Error ? error.message : "Failed to run chat agent"
        ),
      ]);
    } finally {
      setIsChatThinking(false);
    }
  };

  const applyRefactorPlan = async () => {
    if (!activePlan) {
      return;
    }

    const confirmed = window.confirm(
      "Apply this AI refactor plan to your real Chrome bookmarks?"
    );

    if (!confirmed) {
      return;
    }

    setIsApplyingPlan(true);
    setErrorMessage(null);

    try {
      const planBookmarkIds = new Set(activePlan.scope.bookmarkIds);
      const backupJson =
        activePlan.scope.mode === "currentFolder" && activeNode
          ? await manager.exportBookmarksAsJson(activeNode)
          : await manager.exportBookmarkSnapshotAsJson({
              bookmarks: allLeafBookmarks.filter((bookmark) =>
                planBookmarkIds.has(bookmark.id)
              ),
              title: `${activePlan.scope.parentFolderTitle} backup`,
            });
      const record = await manager.applyRefactorPlan(activePlan, backupJson);

      setLastApplyRecord(record);
      setActivePlan(null);
      setSelectedBookmarkIds(new Set());
      setChatMessages((current) => [
        ...current,
        createChatMessage(
          "agent",
          `Applied the plan: moved ${record.movedBookmarkIds.length} bookmarks and cleaned ${record.removedFolderIds.length} empty folders.`
        ),
      ]);
    } catch (error) {
      console.error(error);
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to apply AI plan"
      );
    } finally {
      setIsApplyingPlan(false);
    }
  };

  const renderAgentChat = () => (
    <section className="agent-chat-stage">
      <div className="agent-chat">
        <div className="ai-panel__header">
          <div>
            <span className="ai-panel__eyebrow">Chat</span>
            <h2>AI Chat</h2>
          </div>
          <span className="ai-panel__badge">{getRefactorBookmarks().length} in scope</span>
        </div>

        <div className="ai-conversation" aria-label="Agent chat">
          {chatMessages.map((message) => (
            <div
              key={message.id}
              className={`ai-message ai-message--${message.role}`}
            >
              <span className="ai-message__role">
                {message.role === "user"
                  ? "You"
                  : message.role === "agent"
                    ? "Agent"
                    : "System"}
              </span>
              {message.role === "user" ? (
                <p>{message.content}</p>
              ) : (
                <div
                  className="ai-message__markdown"
                  dangerouslySetInnerHTML={{
                    __html: renderMarkdown(message.content),
                  }}
                />
              )}
            </div>
          ))}
          {(isChatThinking || isPlanning) && (
            <div className="ai-message ai-message--agent">
              <span className="ai-message__role">Agent</span>
              <p>
                {isPlanning
                  ? "Preparing a pending action for approval..."
                  : "Thinking..."}
              </p>
            </div>
          )}
        </div>

        <div className="ai-composer">
          <textarea
            className="textarea textarea-bordered"
            rows={3}
            value={chatInput}
            onChange={(event) => setChatInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendAgentMessage();
              }
            }}
            placeholder="Ask about the current workspace or selected bookmarks"
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={
              chatInput.trim().length === 0 || isChatThinking || isPlanning
            }
            onClick={() => void sendAgentMessage()}
          >
            {isChatThinking || isPlanning ? "Working..." : "Send"}
          </button>
        </div>

        {activePlan && (
          <div className="ai-plan">
            <div className="ai-plan__header">
              <span>Pending approval</span>
              <b>{activePlan.scope.bookmarkIds.length}</b>
            </div>
            <p>{activePlan.summary}</p>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={isApplyingPlan}
              onClick={applyRefactorPlan}
            >
              {isApplyingPlan ? "Applying..." : "Approve and apply"}
            </button>
          </div>
        )}
      </div>
    </section>
  );

  const renderRefactorPanel = (stage = false) => (
    <aside className={stage ? "ai-panel ai-panel--stage" : "ai-panel"}>
      <div className="ai-panel__header">
        <div>
          <span className="ai-panel__eyebrow">Workflow</span>
          <h2>AI Refactor</h2>
        </div>
        <span className="ai-panel__badge">{selectedBookmarkIds.size} selected</span>
      </div>

      <label className="ai-field">
        <span>Instruction</span>
        <textarea
          className="textarea textarea-bordered"
          rows={3}
          value={chatInput}
          onChange={(event) => setChatInput(event.target.value)}
          placeholder="Example: keep work links unchanged, group docs by provider"
        />
      </label>

      <label className="ai-field">
        <span>Scope</span>
        <select
          className="select select-bordered select-sm"
          value={refactorScopeMode}
          onChange={(event) =>
            setRefactorScopeMode(event.target.value as BookmarkRefactorScopeMode)
          }
        >
          {Object.entries(scopeLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <label className="ai-field">
        <span>Naming</span>
        <select
          className="select select-bordered select-sm"
          value={refactorPreferences.namingPreset}
          onChange={(event) =>
            updateRefactorPreference(
              "namingPreset",
              event.target.value as BookmarkNamingPreset
            )
          }
        >
          {Object.entries(namingPresetLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <label className="ai-check">
        <input
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={refactorPreferences.renameBookmarks}
          onChange={(event) =>
            updateRefactorPreference("renameBookmarks", event.target.checked)
          }
        />
        <span>Suggest bookmark renames</span>
      </label>

      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={isPlanning}
        onClick={() => void createRefactorPlan()}
      >
        {isPlanning ? "Planning..." : "Draft default plan"}
      </button>

      {activePlan && (
        <div className="ai-plan">
          <div className="ai-plan__header">
            <span>Future tree</span>
            <b>{activePlan.scope.bookmarkIds.length}</b>
          </div>
          <p>{activePlan.summary}</p>

          <div className="ai-plan__tree">
            {activePlan.folders.map((folder) => (
              <div key={folder.title} className="ai-plan-folder">
                <div className="ai-plan-folder__row">
                  <span>{folder.title}</span>
                  <b>{countPlanFolderBookmarks(folder)}</b>
                </div>
                {(folder.children ?? []).map((child) => (
                  <div
                    key={`${folder.title}-${child.title}`}
                    className="ai-plan-folder__row ai-plan-folder__row--child"
                  >
                    <span>{child.title}</span>
                    <b>{child.bookmarkIds.length}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div className="ai-plan__meta">
            <span>Unchanged {activePlan.unchangedBookmarkIds.length}</span>
            <span>Uncertain {activePlan.uncertainBookmarkIds.length}</span>
            <span>Renames {activePlan.renameSuggestions.length}</span>
          </div>

          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={isApplyingPlan}
            onClick={applyRefactorPlan}
          >
            {isApplyingPlan ? "Applying..." : "Apply with backup"}
          </button>
        </div>
      )}

      {lastApplyRecord && (
        <div className="ai-apply-record">
          Applied {lastApplyRecord.movedBookmarkIds.length} moves and cleaned{" "}
          {lastApplyRecord.removedFolderIds.length} empty old folders.
        </div>
      )}
    </aside>
  );

  return (
    <div className="app">
      <div className="app-shell-glow app-shell-glow--one" aria-hidden="true" />
      <div className="app-shell-glow app-shell-glow--two" aria-hidden="true" />
      {status === ManagerStatus.processing && (
        <progress className="app-progress progress w-56"></progress>
      )}
      <div
        className={
          status === ManagerStatus.processing
            ? "app app-blocked app-content"
            : "app app-content"
        }
      >
        <header className="masthead">
          <div className="masthead__brand">
            <img src={fullLogo} className="logo" alt="AI AI Bookmarks logo" />
            <div className="masthead__copy">
              <span className="masthead__eyebrow">AI bookmark workspace</span>
              <p>
                Organize, search, and clean up your bookmarks without leaving the
                extension.
              </p>
            </div>
          </div>

          <div className="masthead__stats">
            <div className="mini-stat">
              <span className="mini-stat__label">Current folder</span>
              <span className="mini-stat__value">
                {activeNode?.title || "Bookmarks"}
              </span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat__label">Saved links</span>
              <span className="mini-stat__value">{nonFolderBookmarksCount}</span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat__label">Selected</span>
              <span className="mini-stat__value">{selectedBookmarkIds.size}</span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat__label">AI plan</span>
              <span className="mini-stat__value">
                {activePlan ? activePlan.folders.length : "None"}
              </span>
            </div>
          </div>
        </header>

        <div className="app-topbar">
          <div className="tabs tabs-boxed">
            <button
              type="button"
              className={view === "bookmarks" ? "tab tab-active" : "tab"}
              onClick={() => handleViewChange("bookmarks")}
            >
              Bookmarks
            </button>
            <button
              type="button"
              className={view === "chat" ? "tab tab-active" : "tab"}
              onClick={() => handleViewChange("chat")}
            >
              AI Chat
            </button>
            <button
              type="button"
              className={view === "refactor" ? "tab tab-active" : "tab"}
              onClick={() => handleViewChange("refactor")}
            >
              AI Refactor
            </button>
            <button
              type="button"
              className={view === "settings" ? "tab tab-active" : "tab"}
              onClick={() => handleViewChange("settings")}
            >
              Settings
            </button>
          </div>

          <div className="app-topbar__actions">
            {view === "bookmarks" && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm workspace-sidebar-toggle"
                  onClick={() => setIsSidebarOpen(true)}
                >
                  Folders
                </button>

                <button
                  type="button"
                  className="btn btn-neutral btn-sm app-ai-button"
                  disabled={isPlanning}
                  onClick={() => setView("refactor")}
                >
                  Open refactor
                </button>
              </>
            )}
          </div>
        </div>

        {errorMessage && <div className="alert alert-error">{errorMessage}</div>}

        {view === "settings" ? (
          <section className="settings-stage">
            <div className="settings-stage__intro">
              <span className="settings-stage__eyebrow">Configuration</span>
              <h2>Connect an AI provider.</h2>
              <p>
                Keep the token local, switch providers when needed, and use any
                endpoint that speaks the chat completions API.
              </p>
            </div>
            <SettingsPanel
              isSaving={isSavingSettings}
              onReset={() => setSettings(DEFAULT_AI_SETTINGS)}
              onSave={saveSettings}
              settings={settings}
              onUpdate={updateSetting}
            />
          </section>
        ) : view === "chat" ? (
          renderAgentChat()
        ) : view === "refactor" ? (
          <section className="ai-stage">{renderRefactorPanel(true)}</section>
        ) : (
          <div className="workspace">
            <FolderSidebar
              activeFolderId={activeFolderId}
              activeSubfolderId={activeSubfolderId}
              activePathIds={folderPathIds}
              isOpen={isSidebarOpen}
              onImportClick={openImportPicker}
              onClose={() => setIsSidebarOpen(false)}
              onFolderSelect={handleFolderSelect}
              onSubfolderSelect={handleSubfolderSelect}
              rootFolders={rootFolders}
            />

            <section className="workspace-main">
              <div className="workspace-actions">
                <div className="workspace-actions__meta">
                  <span className="workspace-actions__label">Current folder</span>
                  <span className="workspace-actions__value">
                    {activeNode?.title || "Bookmarks"}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={exportCurrentFolder}
                  disabled={!activeNode}
                >
                  Export JSON
                </button>
              </div>

              <div className="stats-row">
                <div className="stat-pill">
                  <span className="stat-pill__label">Current</span>
                  <span className="stat-pill__value">
                    {activeNode?.title || "Bookmarks"}
                  </span>
                </div>
                <div className="stat-pill">
                  <span className="stat-pill__label">Items</span>
                  <span className="stat-pill__value">{nonFolderBookmarksCount}</span>
                </div>
                <div className="stat-pill">
                  <span className="stat-pill__label">Selected</span>
                  <span className="stat-pill__value">{selectedBookmarkIds.size}</span>
                </div>
              </div>

              <BookmarkList
                bookmarks={currentBookmarks}
                bookmarkIcons={bookmarkIcons}
                onSetBookmarkIcon={setBookmarkIcon}
                onToggleBookmarkSelection={toggleBookmarkSelection}
                selectedBookmarkIds={selectedBookmarkIds}
              />
            </section>

            {renderRefactorPanel()}
          </div>
        )}
        <input
          ref={importInputRef}
          accept="application/json,.json"
          className="hidden"
          type="file"
          onChange={handleImportFile}
        />
      </div>
    </div>
  );
}

export default App;
