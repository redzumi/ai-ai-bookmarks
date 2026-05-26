import type { Bookmark } from "../manager/Manager";
import {
  aiClient,
  type AIChatMessage,
} from "../utils/AIClient";
import {
  getBookmarkHost,
  type BookmarkRefactorScopeMode,
} from "./bookmarkRefactor";

export type BookmarkChatContext = {
  activeFolderTitle: string;
  bookmarks: Bookmark[];
  scopeMode: BookmarkRefactorScopeMode;
  selectedCount: number;
};

const describeBookmarks = (bookmarks: Bookmark[]) =>
  bookmarks.slice(0, 80).map((bookmark) => ({
    id: bookmark.id,
    title: bookmark.title || "Untitled",
    url: bookmark.url ?? "",
    host: getBookmarkHost(bookmark.url),
  }));

export class BookmarkChatAgent {
  async reply({
    context,
    message,
  }: {
    context: BookmarkChatContext;
    message: string;
  }) {
    const messages: AIChatMessage[] = [
      {
        role: "system",
        content:
          "You are a bookmark workspace agent. You may suggest actions, but you must not claim to have changed bookmarks. Any write action requires explicit user approval in the app.",
      },
      {
        role: "user",
        content: JSON.stringify(
          {
            userMessage: message,
            currentScope: {
              mode: context.scopeMode,
              activeFolderTitle: context.activeFolderTitle,
              selectedCount: context.selectedCount,
              bookmarkCount: context.bookmarks.length,
            },
            availableActions: [
              "Answer questions about the current bookmark scope.",
              "Suggest that the user opens AI Refactor for a preview/apply workflow.",
              "If the user asks to organize/refactor/move bookmarks, explain that you can prepare it as a pending plan with approval.",
            ],
            bookmarks: describeBookmarks(context.bookmarks),
          },
          null,
          2
        ),
      },
    ];

    return aiClient.sendTextRequest(messages);
  }
}

export const bookmarkChatAgent = new BookmarkChatAgent();
