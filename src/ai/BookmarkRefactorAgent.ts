import type { Bookmark } from "../manager/Manager";
import {
  aiClient,
  type AIChatMessage,
  type AIToolDefinition,
} from "../utils/AIClient";
import {
  normalizeRefactorPlan,
  toPlanningItems,
  type BookmarkRefactorPlan,
  type BookmarkRefactorPreferences,
  type BookmarkRefactorScope,
} from "./bookmarkRefactor";

export const CREATE_REFACTOR_PLAN_TOOL = "create_refactor_plan";

export const createRefactorPlanTool: AIToolDefinition = {
  name: CREATE_REFACTOR_PLAN_TOOL,
  description:
    "Create a virtual bookmark refactor plan. The plan must not mutate real browser bookmarks.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      summary: {
        type: "string",
        description: "Short explanation of the proposed organization.",
      },
      folders: {
        type: "array",
        description:
          "Future folder tree. Use at most two levels. Assign each bookmark id at most once.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            title: { type: "string" },
            bookmarkIds: {
              type: "array",
              items: { type: "string" },
            },
            children: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  title: { type: "string" },
                  bookmarkIds: {
                    type: "array",
                    items: { type: "string" },
                  },
                },
                required: ["title", "bookmarkIds"],
              },
            },
          },
          required: ["title", "bookmarkIds"],
        },
      },
      renameSuggestions: {
        type: "array",
        description:
          "Optional bookmark rename suggestions. Only include these when renameBookmarks is requested.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            bookmarkId: { type: "string" },
            title: { type: "string" },
          },
          required: ["bookmarkId", "title"],
        },
      },
      unchangedBookmarkIds: {
        type: "array",
        items: { type: "string" },
      },
      uncertainBookmarkIds: {
        type: "array",
        items: { type: "string" },
      },
    },
    required: [
      "summary",
      "folders",
      "renameSuggestions",
      "unchangedBookmarkIds",
      "uncertainBookmarkIds",
    ],
  },
};

const namingPresetInstruction = (preset: BookmarkRefactorPreferences["namingPreset"]) => {
  switch (preset) {
    case "short":
      return "Use very short folder names, usually one or two words.";
    case "emoji":
      return "Prefix folder names with one useful emoji, then a short label.";
    case "dev":
      return "Prefer developer-oriented taxonomy such as Docs, Tools, APIs, Infra, Design, Product, Reading.";
    case "custom":
      return "Follow the custom instruction as the primary naming style.";
    case "practical":
    default:
      return "Use practical, plain folder names that are easy to scan.";
  }
};

export class BookmarkRefactorAgent {
  async createPlan({
    bookmarks,
    chatInstruction,
    pathByBookmarkId,
    preferences,
    scope,
  }: {
    bookmarks: Bookmark[];
    chatInstruction: string;
    pathByBookmarkId: Record<string, string>;
    preferences: BookmarkRefactorPreferences;
    scope: BookmarkRefactorScope;
  }): Promise<BookmarkRefactorPlan> {
    const planningItems = toPlanningItems(bookmarks, pathByBookmarkId);
    const messages: AIChatMessage[] = [
      {
        role: "system",
        content:
          "You are an expert bookmark organization agent. You create virtual plans only. Never claim that real bookmarks were changed.",
      },
      {
        role: "user",
        content: JSON.stringify(
          {
            task: "Create a two-level max future bookmark tree.",
            rules: [
              "Call the create_refactor_plan tool. Do not answer in prose.",
              "Use only bookmark ids from the provided bookmarks.",
              "Assign each bookmark id to at most one folder.",
              "Put uncertain items in uncertainBookmarkIds.",
              "Keep unchangedBookmarkIds for items that should not move.",
              preferences.renameBookmarks
                ? "Include concise rename suggestions when titles are noisy."
                : "Do not include rename suggestions.",
              namingPresetInstruction(preferences.namingPreset),
            ],
            customInstruction: preferences.customInstruction,
            chatInstruction,
            scope,
            bookmarks: planningItems,
          },
          null,
          2
        ),
      },
    ];

    const toolCall = await aiClient.createToolCall({
      messages,
      tools: [createRefactorPlanTool],
      toolChoice: CREATE_REFACTOR_PLAN_TOOL,
    });

    return normalizeRefactorPlan({
      rawPlan: toolCall.arguments,
      scope,
      preferences,
    });
  }
}

export const bookmarkRefactorAgent = new BookmarkRefactorAgent();
