import type { Bookmark } from "../manager/Manager";

export type BookmarkRefactorScopeMode =
  | "currentFolder"
  | "selectedBookmarks"
  | "allBookmarks";

export type BookmarkNamingPreset =
  | "practical"
  | "short"
  | "emoji"
  | "dev"
  | "custom";

export type BookmarkRefactorPreferences = {
  customInstruction: string;
  maxDepth: 2;
  namingPreset: BookmarkNamingPreset;
  renameBookmarks: boolean;
};

export type BookmarkRefactorScope = {
  mode: BookmarkRefactorScopeMode;
  parentFolderId: string;
  parentFolderTitle: string;
  bookmarkIds: string[];
};

export type BookmarkRefactorPlanFolder = {
  title: string;
  bookmarkIds: string[];
  children?: BookmarkRefactorPlanFolder[];
};

export type BookmarkRenameSuggestion = {
  bookmarkId: string;
  title: string;
};

export type BookmarkRefactorPlan = {
  id: string;
  createdAt: string;
  scope: BookmarkRefactorScope;
  preferences: BookmarkRefactorPreferences;
  folders: BookmarkRefactorPlanFolder[];
  renameSuggestions: BookmarkRenameSuggestion[];
  unchangedBookmarkIds: string[];
  uncertainBookmarkIds: string[];
  summary: string;
};

export type AppliedRefactorRecord = {
  appliedAt: string;
  backupJson: string;
  createdFolderIds: string[];
  movedBookmarkIds: string[];
  planId: string;
  renamedBookmarkIds: string[];
  removedFolderIds: string[];
};

export type BookmarkPlanningItem = {
  id: string;
  title: string;
  url: string;
  host: string;
  path: string;
  dateAdded?: number;
};

const makePlanId = () =>
  `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const DEFAULT_REFACTOR_PREFERENCES: BookmarkRefactorPreferences = {
  customInstruction: "",
  maxDepth: 2,
  namingPreset: "practical",
  renameBookmarks: false,
};

export const getBookmarkHost = (url: string | undefined) => {
  if (!url) {
    return "";
  }

  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

export const toPlanningItems = (
  bookmarks: Bookmark[],
  pathByBookmarkId: Record<string, string>
): BookmarkPlanningItem[] =>
  bookmarks
    .filter((bookmark) => !bookmark.folder && bookmark.url)
    .map((bookmark) => ({
      id: bookmark.id,
      title: bookmark.title || "Untitled",
      url: bookmark.url ?? "",
      host: getBookmarkHost(bookmark.url),
      path: pathByBookmarkId[bookmark.id] ?? "",
      dateAdded: bookmark.dateAdded,
    }));

const sanitizeTitle = (title: unknown, fallback: string) => {
  if (typeof title !== "string") {
    return fallback;
  }

  const value = title.trim().replace(/\s+/g, " ");
  return value.slice(0, 80) || fallback;
};

const readStringArray = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

const normalizeFolders = (
  rawFolders: unknown,
  allowedIds: Set<string>,
  usedIds: Set<string>,
  depth = 1
): BookmarkRefactorPlanFolder[] => {
  if (!Array.isArray(rawFolders) || depth > 2) {
    return [];
  }

  return rawFolders
    .map((rawFolder, index) => {
      if (typeof rawFolder !== "object" || rawFolder === null) {
        return null;
      }

      const record = rawFolder as Record<string, unknown>;
      const bookmarkIds = readStringArray(record.bookmarkIds).filter((id) => {
        if (!allowedIds.has(id) || usedIds.has(id)) {
          return false;
        }

        usedIds.add(id);
        return true;
      });

      const children = normalizeFolders(
        record.children,
        allowedIds,
        usedIds,
        depth + 1
      );

      return {
        title: sanitizeTitle(record.title, `Folder ${index + 1}`),
        bookmarkIds,
        ...(children.length > 0 ? { children } : {}),
      };
    })
    .filter((folder): folder is BookmarkRefactorPlanFolder => folder !== null)
    .filter(
      (folder) => folder.bookmarkIds.length > 0 || (folder.children?.length ?? 0) > 0
    );
};

export const normalizeRefactorPlan = ({
  rawPlan,
  scope,
  preferences,
}: {
  rawPlan: unknown;
  scope: BookmarkRefactorScope;
  preferences: BookmarkRefactorPreferences;
}): BookmarkRefactorPlan => {
  const record =
    typeof rawPlan === "object" && rawPlan !== null
      ? (rawPlan as Record<string, unknown>)
      : {};
  const allowedIds = new Set(scope.bookmarkIds);
  const usedIds = new Set<string>();
  const folders = normalizeFolders(record.folders, allowedIds, usedIds);
  const readFilteredIds = (value: unknown) =>
    readStringArray(value).filter((id) => allowedIds.has(id) && !usedIds.has(id));

  const renameSuggestions = Array.isArray(record.renameSuggestions)
    ? record.renameSuggestions
        .map((item) => {
          if (typeof item !== "object" || item === null) {
            return null;
          }

          const suggestion = item as Record<string, unknown>;
          const bookmarkId =
            typeof suggestion.bookmarkId === "string" ? suggestion.bookmarkId : "";

          if (!allowedIds.has(bookmarkId)) {
            return null;
          }

          return {
            bookmarkId,
            title: sanitizeTitle(suggestion.title, ""),
          };
        })
        .filter(
          (item): item is BookmarkRenameSuggestion =>
            item !== null && item.title.length > 0
        )
    : [];

  const unchangedBookmarkIds = readFilteredIds(record.unchangedBookmarkIds);
  const uncertainBookmarkIds = readFilteredIds(record.uncertainBookmarkIds);
  const accountedIds = new Set([
    ...usedIds,
    ...unchangedBookmarkIds,
    ...uncertainBookmarkIds,
  ]);

  for (const bookmarkId of scope.bookmarkIds) {
    if (!accountedIds.has(bookmarkId)) {
      uncertainBookmarkIds.push(bookmarkId);
    }
  }

  return {
    id: makePlanId(),
    createdAt: new Date().toISOString(),
    scope,
    preferences,
    folders,
    renameSuggestions,
    unchangedBookmarkIds,
    uncertainBookmarkIds,
    summary: sanitizeTitle(
      record.summary,
      `Prepared ${folders.length} folders for ${scope.bookmarkIds.length} bookmarks.`
    ),
  };
};
