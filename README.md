# AI AI Bookmarks

<p align="center">
  <a href="https://github.com/redzumi/ai-ai-bookmarks">
    <img alt="AI AI Bookmarks" src="https://raw.githubusercontent.com/redzumi/ai-ai-bookmarks/master/src/assets/full-logo.svg" width="180">
  </a>
</p>

<p align="center">
  Chrome extension for managing, backing up, and reorganizing bookmarks with an approval-based AI agent.
</p>

<p align="center">
  <img alt="AI AI Bookmarks workspace screenshot" src="docs/assets/ai-ai-bookmarks-workspace.png" width="100%">
</p>

## What it does

- Browse Chrome bookmarks in a focused workspace with root folders, nested folders, and compact link rows.
- Select bookmarks, inspect hosts and added dates, and assign custom emoji or image icons.
- Import and export bookmark folders as JSON for backup, migration, or recovery.
- Chat with an AI agent that can inspect the bookmark workspace and propose actions.
- Generate virtual AI refactor plans before changing real Chrome bookmarks.
- Apply AI plans only after explicit approval, with a JSON backup created before the mutation.
- Switch between OpenAI, DeepSeek, Anthropic, and Gemini provider presets.

## Features

- Bookmark workspace: navigate folders and nested subfolders without leaving the extension.
- AI Chat: ask questions about the bookmark workspace and let the agent prepare pending actions.
- AI Refactor: choose scope, naming style, rename behavior, and draft a future folder tree.
- Approval gate: AI-generated changes are previewed first and applied only after the user approves.
- Backup-first apply: refactor apply creates a JSON snapshot before moving bookmarks.
- Cleanup pass: empty old folders are removed after apply when they are safe to remove.
- Local settings: provider, model, and API key are stored in extension storage.
- Provider adapters: OpenAI-compatible providers plus native Anthropic Messages API support.

## Supported providers

The extension currently includes presets for:

- OpenAI
- DeepSeek
- Anthropic
- Gemini

Provider presets live in [`src/settings/ai.ts`](src/settings/ai.ts).

## Screenshots

<p align="center">
  <img alt="AI AI Bookmarks workspace screenshot" src="docs/assets/ai-ai-bookmarks-workspace.png" width="100%">
</p>

<p align="center">
  <img alt="AI AI Bookmarks AI chat screenshot" src="docs/assets/ai-ai-bookmarks-chat.png" width="100%">
</p>

<p align="center">
  <img alt="AI AI Bookmarks AI refactor screenshot" src="docs/assets/ai-ai-bookmarks-refactor.png" width="100%">
</p>

<p align="center">
  <img alt="AI AI Bookmarks settings screenshot" src="docs/assets/ai-ai-bookmarks-settings.png" width="100%">
</p>

Preview images are generated separately with `npm run preview:screenshots` and written to `docs/assets/preview`.

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Build the extension:

```bash
npm run build
```

3. Open `chrome://extensions`
4. Enable Developer mode
5. Click `Load unpacked`
6. Select the generated `dist` folder

## How to use

1. Open the extension.
2. Go to `Settings`.
3. Pick an AI provider.
4. Set the model name and API key.
5. Save the settings.
6. Use `Bookmarks` to browse and select links.
7. Use `AI Chat` for agent-assisted inspection and pending actions.
8. Use `AI Refactor` to draft, preview, and approve bookmark reorganization.

## Development

- `npm run dev` - start Vite in development mode
- `npm run build` - type-check and build the extension
- `npm run lint` - run ESLint
- `npm run screenshots` - capture real UI screenshots from a local Chrome/Chromium session
- `npm run preview:screenshots` - generate preview screenshots in `docs/assets/preview`
- `npm run preview` - preview the production build

## Privacy and permissions

- Settings are stored locally in the extension.
- Requests go directly to the selected AI provider endpoint.
- Bookmark changes are performed through Chrome's bookmarks API after approval.
- Broad host access is currently used to fetch bookmark favicons and provider APIs.

## Project notes

- AI provider settings live in [`src/settings/ai.ts`](src/settings/ai.ts).
- Provider request handling lives in [`src/utils/AIClient.ts`](src/utils/AIClient.ts).
- Bookmark mutation and backup logic lives in [`src/manager/Manager.ts`](src/manager/Manager.ts).
- The AI roadmap is tracked in [`ROADMAP.md`](ROADMAP.md).

## License

MIT
