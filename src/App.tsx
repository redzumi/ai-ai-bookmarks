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
  DEFAULT_OPENAI_SETTINGS,
  sanitizeOpenAISettings,
  type OpenAISettings,
} from "./settings/openai";
import { openAIClient } from "./utils/OpenAIClient";
import { useBookmarkWorkspace } from "./hooks/useBookmarkWorkspace";
import { collectLeafBookmarks } from "./utils/bookmarkTree";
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

type View = "bookmarks" | "settings";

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

function App() {
  const [status, setStatus] = useState(manager.status);
  const [view, setView] = useState<View>("bookmarks");
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [settings, setSettings] = useState<OpenAISettings>(
    DEFAULT_OPENAI_SETTINGS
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
  const [chatMessages, setChatMessages] = useState<string[]>([
    "Tell the agent how you want this bookmark area organized.",
  ]);
  const [activePlan, setActivePlan] = useState<BookmarkRefactorPlan | null>(null);
  const [lastApplyRecord, setLastApplyRecord] =
    useState<AppliedRefactorRecord | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isApplyingPlan, setIsApplyingPlan] = useState(false);

  const {
    activeNode,
    activeFolderId,
    activeSubfolderId,
    bookmarkTree,
    bookmarkIcons,
    categories,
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
    void openAIClient.getSettings().then(setSettings).catch(console.error);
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

  const handledBookmarksCount = Object.values(categories).reduce(
    (total, category) => total + category.length,
    0
  );

  const activeCategoryCount = Object.keys(categories).length;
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

  const updateSetting = (key: keyof OpenAISettings) => (
    event: ChangeEvent<HTMLInputElement>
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
      const nextSettings = sanitizeOpenAISettings(settings);

      setSettings(nextSettings);
      await openAIClient.saveSettings(nextSettings);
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

  const createRefactorPlan = async () => {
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
        `You: ${chatInstruction}`,
        `Agent: ${plan.summary}`,
      ]);
    } catch (error) {
      console.error(error);
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to create AI plan"
      );
    } finally {
      setIsPlanning(false);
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
        `Applied plan ${record.planId}: moved ${record.movedBookmarkIds.length} bookmarks.`,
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
              <span className="mini-stat__label">AI grouped</span>
              <span className="mini-stat__value">{handledBookmarksCount}</span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat__label">Categories</span>
              <span className="mini-stat__value">{activeCategoryCount}</span>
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
                  onClick={createRefactorPlan}
                >
                  {isPlanning ? "Planning..." : "Refactor with AI"}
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
              <h2>Connect an OpenAI-compatible provider.</h2>
              <p>
                Keep the token local, switch providers when needed, and use any
                endpoint that speaks the chat completions API.
              </p>
            </div>
            <SettingsPanel
              isSaving={isSavingSettings}
              onReset={() => setSettings(DEFAULT_OPENAI_SETTINGS)}
              onSave={saveSettings}
              settings={settings}
              onUpdate={updateSetting}
            />
          </section>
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
                  <span className="stat-pill__label">AI done</span>
                  <span className="stat-pill__value">{handledBookmarksCount}</span>
                </div>
              </div>

              <BookmarkList
                bookmarks={currentBookmarks}
                bookmarkIcons={bookmarkIcons}
                onSetBookmarkIcon={setBookmarkIcon}
                onToggleBookmarkSelection={toggleBookmarkSelection}
                selectedBookmarkIds={selectedBookmarkIds}
              />

              {Object.keys(categories).length > 0 && (
                <div className="categories-strip">
                  {Object.entries(categories).map(([key, value]) => (
                    <div key={key} className="category-chip">
                      <span>{key}</span>
                      <b>{value.length}</b>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <aside className="ai-panel">
              <div className="ai-panel__header">
                <div>
                  <span className="ai-panel__eyebrow">Agent</span>
                  <h2>AI refactor</h2>
                </div>
                <span className="ai-panel__badge">
                  {selectedBookmarkIds.size} selected
                </span>
              </div>

              <label className="ai-field">
                <span>Scope</span>
                <select
                  className="select select-bordered select-sm"
                  value={refactorScopeMode}
                  onChange={(event) =>
                    setRefactorScopeMode(
                      event.target.value as BookmarkRefactorScopeMode
                    )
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

              <label className="ai-field">
                <span>Custom instruction</span>
                <textarea
                  className="textarea textarea-bordered"
                  rows={3}
                  value={refactorPreferences.customInstruction}
                  onChange={(event) =>
                    updateRefactorPreference(
                      "customInstruction",
                      event.target.value
                    )
                  }
                  placeholder="Example: keep work links unchanged, group docs by provider"
                />
              </label>

              <div className="ai-chat">
                {chatMessages.map((message, index) => (
                  <p key={`${message}-${index}`}>{message}</p>
                ))}
              </div>

              <label className="ai-field">
                <span>Message</span>
                <textarea
                  className="textarea textarea-bordered"
                  rows={3}
                  value={chatInput}
                  onChange={(event) => setChatInput(event.target.value)}
                  placeholder="Organize this into dev, product, design, and reading"
                />
              </label>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isPlanning}
                onClick={createRefactorPlan}
              >
                {isPlanning ? "Planning..." : "Create virtual plan"}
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
                  Applied {lastApplyRecord.movedBookmarkIds.length} moves. Backup
                  saved in local history.
                </div>
              )}
            </aside>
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
