import type { Bookmark } from "../manager/Manager";
import {
  aiClient,
  type AIChatMessage,
  type AIToolDefinition,
} from "../utils/AIClient";
import {
  getBookmarkHost,
  normalizeRefactorPlan,
  toPlanningItems,
  type BookmarkRefactorPlan,
  type BookmarkRefactorPreferences,
  type BookmarkRefactorScope,
  type BookmarkRefactorScopeMode,
} from "./bookmarkRefactor";
import { createRefactorPlanTool } from "./BookmarkRefactorAgent";

export type BookmarkChatContext = {
  activeFolderTitle: string;
  allBookmarks: Bookmark[];
  currentScopeBookmarks: Bookmark[];
  pathByBookmarkId: Record<string, string>;
  preferences: BookmarkRefactorPreferences;
  scope: BookmarkRefactorScope;
  scopeMode: BookmarkRefactorScopeMode;
  selectedCount: number;
};

export type BookmarkChatReply =
  | {
      kind: "answer";
      content: string;
    }
  | {
      kind: "refactor_plan";
      content: string;
      plan: BookmarkRefactorPlan;
    };

const describeBookmarks = (bookmarks: Bookmark[]) =>
  bookmarks.slice(0, 220).map((bookmark) => ({
    id: bookmark.id,
    title: bookmark.title || "Untitled",
    url: bookmark.url ?? "",
    host: getBookmarkHost(bookmark.url),
  }));

const ANSWER_USER_TOOL = "answer_user";

const answerUserTool: AIToolDefinition = {
  name: ANSWER_USER_TOOL,
  description:
    "Answer the user's bookmark question without changing bookmarks. Use markdown.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      content: {
        type: "string",
        description: "Markdown response for the user.",
      },
    },
    required: ["content"],
  },
};

const readContent = (value: unknown, fallback: string) => {
  if (typeof value !== "object" || value === null) {
    return fallback;
  }

  const content = (value as Record<string, unknown>).content;
  return typeof content === "string" && content.trim() ? content : fallback;
};

export class BookmarkChatAgent {
  async reply({
    context,
    message,
  }: {
    context: BookmarkChatContext;
    message: string;
  }): Promise<BookmarkChatReply> {
    const messages: AIChatMessage[] = [
      {
        role: "system",
        content:
          "You are a bookmark workspace agent with tools. You can answer questions or create a virtual refactor plan. Never claim real bookmarks changed. Any write action requires explicit user approval after your tool call.",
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
              bookmarkCount: context.currentScopeBookmarks.length,
            },
            allBookmarkCount: context.allBookmarks.length,
            availableActions: [
              "Use answer_user for read-only discussion, search, summaries, and explanations.",
              "Use create_refactor_plan when the user asks to organize, refactor, move, clean, group, or create folders. This only creates a pending plan for approval.",
            ],
            scopeBookmarkIds: context.scope.bookmarkIds,
            allBookmarks: toPlanningItems(
              context.allBookmarks,
              context.pathByBookmarkId
            ),
            currentScopeBookmarks: describeBookmarks(context.currentScopeBookmarks),
          },
          null,
          2
        ),
      },
    ];

    const toolCall = await aiClient.createToolCall({
      messages,
      tools: [answerUserTool, createRefactorPlanTool],
      toolChoice: "auto",
    });

    if (toolCall.name === "create_refactor_plan") {
      const plan = normalizeRefactorPlan({
        rawPlan: toolCall.arguments,
        scope: context.scope,
        preferences: context.preferences,
      });

      return {
        kind: "refactor_plan",
        plan,
        content: `${plan.summary}\n\nI prepared this as a pending plan. Review and approve it before anything changes.`,
      };
    }

    return {
      kind: "answer",
      content: readContent(toolCall.arguments, "I could not produce a response."),
    };
  }
}

export const bookmarkChatAgent = new BookmarkChatAgent();
