import { Storage } from "../storage/Storage";
import { AIHandler } from "../utils/AIHandler";
import { SimpleEventEmitter } from "../utils/SimpleEventEmitter";
import {
  normalizeBookmarkImport,
  type BookmarkJsonNode,
  serializeBookmarkNode,
  serializeBookmarkTree,
} from "../utils/bookmarkJson";
import type {
  AppliedRefactorRecord,
  BookmarkRefactorPlan,
  BookmarkRefactorPlanFolder,
} from "../ai/bookmarkRefactor";

export enum ManagerStatus {
  idle = "idle",
  processing = "processing",
}

export type Bookmark = Omit<chrome.bookmarks.BookmarkTreeNode, "children"> & {
  children?: Bookmark[];
  folder?: boolean;
};
export type BookmarkIcon = {
  kind: "emoji" | "url";
  value: string;
};
export type BookmarkIconsById = Record<string, BookmarkIcon>;
export type Categories = { [key: string]: number[] };
export type CategoriesByFolder = Record<string, Categories>;

const CATEGORIES_STORAGE_KEY = "categories-by-folder";
const LEGACY_CATEGORIES_STORAGE_KEY = "categories";
const BOOKMARK_ICONS_STORAGE_KEY = "bookmark-icons";
const APPLIED_REFACTOR_HISTORY_KEY = "applied-refactor-history";

export class Manager extends SimpleEventEmitter {
  public status: ManagerStatus = ManagerStatus.idle;

  private storage = new Storage();
  private aiHandler = new AIHandler();

  private bookmarkTree: Bookmark[] = [];
  private bookmarks: Bookmark[] = [];
  private bookmarkIcons: BookmarkIconsById = {};
  private categoriesByFolder: CategoriesByFolder = {};

  constructor() {
    super();

    this.bindBookmarkListeners();
    void this.initialize();
  }

  getBookmarks(): Bookmark[] {
    return this.bookmarks;
  }

  getBookmarkIcons(): BookmarkIconsById {
    return this.bookmarkIcons;
  }

  getBookmarkTree(): Bookmark[] {
    return this.bookmarkTree;
  }

  getRootFolders(): Bookmark[] {
    const root = this.bookmarkTree[0];
    const children = root?.children ?? this.bookmarkTree;

    return children.filter((item) => item.folder === true);
  }

  async saveBookmarks() {
    await this.storage.set("bookmarks", JSON.stringify(this.bookmarks));
  }

  async setBookmarkIcon(bookmarkId: string, rawValue: string | null) {
    const value = rawValue?.trim() ?? "";

    const nextIcons = { ...this.bookmarkIcons };

    if (!value) {
      delete nextIcons[bookmarkId];
    } else {
      nextIcons[bookmarkId] = this.parseBookmarkIconValue(value);
    }

    this.bookmarkIcons = nextIcons;
    await this.storage.setJSON(BOOKMARK_ICONS_STORAGE_KEY, this.bookmarkIcons);
    this.emit("bookmarkIconsUpdate", this.bookmarkIcons);
  }

  async exportBookmarksAsJson(bookmark: Bookmark) {
    const root = serializeBookmarkNode(bookmark);

    if (!root) {
      throw new Error("Cannot export an empty folder");
    }

    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        root,
        version: 1,
      },
      null,
      2
    );
  }

  async importBookmarksFromJson(raw: string, parentId?: string | null) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Invalid JSON file");
    }

    const nodes = normalizeBookmarkImport(parsed);

    if (nodes.length === 0) {
      throw new Error("JSON does not contain folders or bookmarks to import");
    }

    for (const node of nodes) {
      await this.createBookmarkNode(node, parentId ?? undefined);
    }

    await this.loadBookmarks();
  }

  async exportBookmarkSnapshotAsJson({
    bookmarks,
    title,
  }: {
    bookmarks: Bookmark[];
    title: string;
  }) {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        root: {
          title,
          children: serializeBookmarkTree(bookmarks),
        },
        version: 1,
      },
      null,
      2
    );
  }

  async applyRefactorPlan(plan: BookmarkRefactorPlan, backupJson: string) {
    if (!chrome?.bookmarks) {
      throw new Error("Chrome bookmarks API is not available");
    }

    const createdFolderIds: string[] = [];
    const movedBookmarkIds: string[] = [];
    const renamedBookmarkIds: string[] = [];

    const applyFolder = async (
      folder: BookmarkRefactorPlanFolder,
      parentId: string
    ) => {
      const createdFolder = await this.createFolder(parentId, folder.title);
      createdFolderIds.push(createdFolder.id);

      for (const bookmarkId of folder.bookmarkIds) {
        await this.moveBookmark(bookmarkId, createdFolder.id);
        movedBookmarkIds.push(bookmarkId);
      }

      for (const child of folder.children ?? []) {
        await applyFolder(child, createdFolder.id);
      }
    };

    for (const folder of plan.folders) {
      await applyFolder(folder, plan.scope.parentFolderId);
    }

    if (plan.preferences.renameBookmarks) {
      for (const suggestion of plan.renameSuggestions) {
        await this.renameBookmark(suggestion.bookmarkId, suggestion.title);
        renamedBookmarkIds.push(suggestion.bookmarkId);
      }
    }

    await this.loadBookmarks();

    const record: AppliedRefactorRecord = {
      appliedAt: new Date().toISOString(),
      backupJson,
      createdFolderIds,
      movedBookmarkIds,
      planId: plan.id,
      renamedBookmarkIds,
    };

    const history = await this.storage.getJSON<AppliedRefactorRecord[]>(
      APPLIED_REFACTOR_HISTORY_KEY,
      []
    );
    await this.storage.setJSON(APPLIED_REFACTOR_HISTORY_KEY, [
      record,
      ...history.slice(0, 9),
    ]);

    return record;
  }

  async handleBookmarks(bookmarks: Bookmark[] = this.bookmarks, folderId = "all") {
    this.setStatus(ManagerStatus.processing);

    try {
      const categories = await this.aiHandler.handleBookmarks(bookmarks);
      await this.setCategories(folderId, categories);
    } finally {
      this.setStatus(ManagerStatus.idle);
    }
  }

  getCategories(folderId = "all") {
    return this.categoriesByFolder[folderId] ?? {};
  }

  private async initialize() {
    await this.loadBookmarks();
    await this.loadCategories();
    await this.loadBookmarkIcons();
  }

  private bindBookmarkListeners() {
    if (!chrome?.bookmarks) {
      return;
    }

    const refreshBookmarks = () => {
      void this.loadBookmarks();
    };

    chrome.bookmarks.onCreated.addListener(refreshBookmarks);
    chrome.bookmarks.onRemoved.addListener(refreshBookmarks);
    chrome.bookmarks.onChanged.addListener(refreshBookmarks);
    chrome.bookmarks.onMoved.addListener(refreshBookmarks);
    chrome.bookmarks.onChildrenReordered.addListener(refreshBookmarks);
    chrome.bookmarks.onImportEnded.addListener(refreshBookmarks);
  }

  private async loadBookmarks() {
    if (!chrome?.bookmarks) {
      return [];
    }

    const tree = await new Promise<Bookmark[]>((resolve) => {
      chrome.bookmarks.getTree((items) => {
        resolve(this.normalizeTree(items as Bookmark[]));
      });
    });

    this.bookmarkTree = tree;
    this.bookmarks = this.readBookmarks(tree, []);
    await this.pruneBookmarkIcons(new Set(this.bookmarks.map((bookmark) => bookmark.id)));
    await this.saveBookmarks();
    this.emit("treeUpdate", this.bookmarkTree);
    this.emit("bookmarksUpdate", this.bookmarks);

    return this.bookmarks;
  }

  private async loadCategories() {
    let raw = await this.storage.getJSON<CategoriesByFolder | Categories>(
      CATEGORIES_STORAGE_KEY,
      {}
    );

    if (Object.keys(raw).length === 0) {
      const legacyRaw = await this.storage.getJSON<Categories>(
        LEGACY_CATEGORIES_STORAGE_KEY,
        {}
      );

      if (Object.keys(legacyRaw).length > 0) {
        raw = legacyRaw as Categories;
      }
    }

    this.categoriesByFolder = this.normalizeCategoriesByFolder(raw);
    this.emit("categoriesUpdate", this.categoriesByFolder);
    return this.categoriesByFolder;
  }

  private async loadBookmarkIcons() {
    this.bookmarkIcons = await this.storage.getJSON<BookmarkIconsById>(
      BOOKMARK_ICONS_STORAGE_KEY,
      {}
    );
    await this.pruneBookmarkIcons(new Set(this.bookmarks.map((bookmark) => bookmark.id)));
    this.emit("bookmarkIconsUpdate", this.bookmarkIcons);
    return this.bookmarkIcons;
  }

  private normalizeTree(tree: Bookmark[]): Bookmark[] {
    return tree.map((item) => {
      const children = item.children ? this.normalizeTree(item.children as Bookmark[]) : undefined;

      return {
        ...item,
        folder: item.children !== undefined,
        children,
      };
    });
  }

  private async createBookmarkNode(
    node: BookmarkJsonNode,
    parentId?: string
  ): Promise<chrome.bookmarks.BookmarkTreeNode> {
    const isFolder = !node.url || Array.isArray(node.children);
    const title = node.title?.trim() || (isFolder ? "Untitled folder" : "Untitled bookmark");

    const createdNode = await new Promise<chrome.bookmarks.BookmarkTreeNode>(
      (resolve, reject) => {
        chrome.bookmarks.create(
          {
            parentId,
            title,
            ...(isFolder ? {} : { url: node.url }),
          },
          (created) => {
            const lastError = chrome.runtime?.lastError;

            if (lastError) {
              reject(new Error(lastError.message));
              return;
            }

            resolve(created);
          }
        );
      }
    );

    if (isFolder && node.children?.length) {
      for (const child of node.children) {
        await this.createBookmarkNode(child, createdNode.id);
      }
    }

    return createdNode;
  }

  private async createFolder(parentId: string, title: string) {
    return await new Promise<chrome.bookmarks.BookmarkTreeNode>(
      (resolve, reject) => {
        chrome.bookmarks.create({ parentId, title }, (created) => {
          const lastError = chrome.runtime?.lastError;

          if (lastError) {
            reject(new Error(lastError.message));
            return;
          }

          resolve(created);
        });
      }
    );
  }

  private async moveBookmark(bookmarkId: string, parentId: string) {
    return await new Promise<chrome.bookmarks.BookmarkTreeNode>(
      (resolve, reject) => {
        chrome.bookmarks.move(bookmarkId, { parentId }, (moved) => {
          const lastError = chrome.runtime?.lastError;

          if (lastError) {
            reject(new Error(lastError.message));
            return;
          }

          resolve(moved);
        });
      }
    );
  }

  private async renameBookmark(bookmarkId: string, title: string) {
    return await new Promise<chrome.bookmarks.BookmarkTreeNode>(
      (resolve, reject) => {
        chrome.bookmarks.update(bookmarkId, { title }, (updated) => {
          const lastError = chrome.runtime?.lastError;

          if (lastError) {
            reject(new Error(lastError.message));
            return;
          }

          resolve(updated);
        });
      }
    );
  }

  readBookmarks(tree: Bookmark[], items: Bookmark[]) {
    tree.forEach((item) => {
      items.push({ ...item, folder: item.children !== undefined });

      if (item.children) {
        this.readBookmarks(item.children, items);
      }
    });

    return items;
  }

  private async pruneBookmarkIcons(existingIds: Set<string>) {
    const nextIcons: BookmarkIconsById = {};

    for (const [bookmarkId, icon] of Object.entries(this.bookmarkIcons)) {
      if (existingIds.has(bookmarkId)) {
        nextIcons[bookmarkId] = icon;
      }
    }

    if (Object.keys(nextIcons).length === Object.keys(this.bookmarkIcons).length) {
      return;
    }

    this.bookmarkIcons = nextIcons;
    await this.storage.setJSON(BOOKMARK_ICONS_STORAGE_KEY, this.bookmarkIcons);
  }

  private parseBookmarkIconValue(value: string): BookmarkIcon {
    if (/^https?:\/\//i.test(value)) {
      return { kind: "url", value };
    }

    return { kind: "emoji", value };
  }

  private normalizeCategoriesByFolder(
    raw: CategoriesByFolder | Categories
  ): CategoriesByFolder {
    const values = Object.values(raw);

    if (values.length === 0) {
      return {};
    }

    const looksLikeLegacyCategories = values.every((value) => Array.isArray(value));

    if (looksLikeLegacyCategories) {
      return { all: raw as Categories };
    }

    return raw as CategoriesByFolder;
  }

  async setCategories(folderId: string, categories: Categories) {
    this.categoriesByFolder = {
      ...this.categoriesByFolder,
      [folderId]: categories,
    };
    await this.storage.setJSON(CATEGORIES_STORAGE_KEY, this.categoriesByFolder);
    this.emit("categoriesUpdate", this.categoriesByFolder);
  }

  setStatus(status: ManagerStatus) {
    this.status = status;
    this.emit("statusUpdate", status);
  }
}

export const manager = new Manager();
