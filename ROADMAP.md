# AI Bookmark Refactor + Agent Roadmap

## Summary

Build AI functionality around one core domain object: `BookmarkRefactorPlan`.
The user chooses a scope, sets organization and naming preferences, the agent
analyzes bookmarks through a tool loop, builds a virtual future tree up to two
levels deep, shows a preview, saves minimal history, and only applies physical
Chrome bookmark changes after explicit approval.

Default UX:

- Scope: current folder, selected bookmarks, or all bookmarks.
- Storage: virtual first, with no immediate Chrome bookmark changes.
- Apply: move original bookmarks.
- Safety: create a JSON backup before apply.
- LLM: tool calling.
- Chat v1: full tool loop for planning, with write actions gated by explicit
  plan/apply approval.

## Key Changes

- Introduce AI refactor domain types:
  - `BookmarkRefactorScope`: `currentFolder`, `selectedBookmarks`, or
    `allBookmarks`.
  - `BookmarkRefactorPreferences`: max depth `2`, naming preset, custom
    instruction, and `renameBookmarks`.
  - `BookmarkRefactorPlan`: virtual folder tree, bookmark assignments, rename
    suggestions, unchanged/uncertain bookmark lists, and summary.
  - `AppliedRefactorRecord`: plan id, timestamp, backup JSON, and applied
    operations.
- Add an internal tool registry with MCP-compatible shape:
  - Read tools: list tree, list folder, search bookmarks, get selected
    bookmarks.
  - Planning tools: create virtual refactor plan, revise plan, explain plan.
  - Apply tools: create folder, move bookmark, rename bookmark, apply refactor
    plan.
- Keep tool execution inside the extension for v1. Design contracts so these
  tools can later move behind a real MCP server without changing the product
  model.
- Replace or extend the old category-only AI flow with an agent/planner flow
  based on `BookmarkRefactorPlan`.

## UX Flow

- Add an AI panel/chat next to the bookmark workspace.
- Primary action: `Refactor with AI`.
- Before planning, show controls for:
  - Scope: current folder, checked bookmarks, or all bookmarks.
  - Naming preset: Practical, Short, Emoji, Dev, or Custom.
  - Rename bookmarks checkbox.
  - Optional custom instruction.
- After the tool loop completes, show a future-tree preview:
  - Folders and subfolders up to two levels.
  - Bookmark counts in each branch.
  - Rename suggestions separately.
  - Uncertain and unchanged bookmarks separately.
  - Agent summary.
- `Apply` flow:
  - Export a backup JSON snapshot for the selected scope.
  - Create missing folders.
  - Move original bookmarks.
  - Apply rename suggestions only when `renameBookmarks` is enabled.
  - Save a minimal history record.
- Chat v1:
  - Accept commands like “organize the current folder by dev/product/design and
    do not touch work links”.
  - Read the tree and current scope.
  - Build or revise a plan.
  - Never physically change bookmarks without explicit `Apply`.

## Technical Sequence

1. Add types and storage for `BookmarkRefactorPlan`, preferences, and history.
2. Add bookmark operations to `Manager`: create folder, move bookmark, rename
   bookmark, apply plan, export backup for scope.
3. Implement a planner adapter: LLM tool calling receives a bookmark snapshot
   and returns a validated plan.
4. Add future-tree preview UI without changing Chrome bookmarks.
5. Wire apply with backup JSON and minimal history.
6. Add chat as a second entry point into the same planner/tool registry.
7. Later add semantic search and duplicate cleanup as new tools.

## Test Plan

- Unit-level scenarios:
  - Build scope from current folder, selected bookmarks, and all bookmarks.
  - Validate AI plans.
  - Reject bookmark ids outside the selected scope.
  - Generate apply operations.
  - Create backup JSON before apply.
- Extension scenarios:
  - AI builds a virtual tree and Chrome bookmarks do not change before apply.
  - Apply creates two-level folders and moves bookmarks.
  - Rename suggestions are skipped when `renameBookmarks` is disabled.
  - All-bookmarks scope completes without crashing.
  - Selected-bookmarks scope does not touch unselected links.
  - LLM/API errors show a recoverable state and do not lose the last plan.
- Regression:
  - `npm run build`
  - Screenshot flow after AI preview/chat UI changes.

## Assumptions

- Tool calling is the primary LLM contract in v1. Providers that do not support
  tools should show a clear AI panel/settings error.
- A real MCP bridge is out of scope for v1. Internal tools should still use an
  MCP-like shape.
- Undo is out of scope for v1. Recovery is handled through backup JSON.
- Physical apply always requires explicit user confirmation.
- Maximum AI-generated folder depth in v1 is two levels.
