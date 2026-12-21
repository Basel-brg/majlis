<div align="center">

<img src="docs/banner.jpg" width="100%" alt="Three AI models in conversation around an Arabic majlis table" />

<img src="docs/logo.svg" width="72" alt="Majlis logo" />

# Majlis

**Ask Codex, Claude and Gemini the same question at once. Let them debate, then get a summary of where they agree and where they don't.**

A local macOS app in English and Arabic that runs on your own subscriptions.

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-111?logo=apple)](https://github.com/Basel-brg/majlis/releases/latest)
[![Version](https://img.shields.io/github/v/release/Basel-brg/majlis?label=version)](https://github.com/Basel-brg/majlis/releases/latest)
[![License: PolyForm Strict](https://img.shields.io/badge/License-Personal%20use%20only-2f7a5b)](LICENSE.md)

[العربية](README.md) · **English**

### [⬇ Download the app (DMG)](https://github.com/Basel-brg/majlis/releases/latest)

</div>

![The council table: three answers side by side](docs/screenshots/answers-en.png)

## Why Majlis?

One model gives you one opinion, and every model has its blind spots.
Majlis sends your question to all three at once and shows the answers side by side. Then each model critiques the others, and you get an **agreement map** with a single recommendation.

## Features

- **Group Chat:** a single WhatsApp-style timeline with persistent CLI sessions (`--resume`), sequential relay or parallel replies, `@mention` targeting (`@codex` / `@claude` / `@gemini`), reply-to-quote, skip/stop controls, and on-demand discussion follow-up rounds.
- **Group Skills & Team Roles:** activate any local `SKILL.md` (such as `brainstorming`) or assign custom per-agent roles (Architect, Security Reviewer, Product/UX…), plus one-click Group Presets.
- **Pinned messages & `SPEC.md` export:** pin key bubbles to the top of a group chat and export the group summary and agreement map directly to a `SPEC.md` file in your project.
- **Project Workspace mode (no size limit):** open a project folder directly for agent sessions in **Read-only** or **Read & Edit** mode with an instant toggle above the composer.
- **Drag-and-drop files & image paste:** drop code, text, `PDF`, or `DOCX` files (up to `4 MB` per file / `8 MB` total) or paste screenshots (`Cmd+V`) directly into Group Chat for all three models to inspect.
- **Council table:** three answers side by side, with a model and reasoning level for each provider.
- **Debate rounds:** one or two rounds where each model reads and answers the others.
- **Agreement map:** every point, each model's stance on it (in Council or full-conversation Group summary), and a link back to the original reply.
- **Sidebar organization & session indicators:** filter by All / Councils / Groups, pin and rename chats, view active session/token badges and reset sessions, plus hover quota cards showing Gemini's 5-hour and weekly remaining limits.
- **Private follow-up:** continue with one model without touching the council thread.
- **Project files:** attach files from your project, with a preview before sending and sensitive files filtered out.
- **Execute and review:** let a model apply a plan in a separate Git worktree, and review the diff before accepting anything.
- **Decision log:** save a decision with its reasons, the strongest objection and a review date.
- **Search** across every conversation and decision.
- **Clear quota messages:** when a subscription runs out, the app says which one and when to retry.
- **Arabic and English** UI, light and dark themes.

![Agreement map](docs/screenshots/map-en.png)

## Install

### 1. Install at least one CLI and sign in

Majlis needs no API keys. It uses the official command-line tools with your subscription:

| Model  | Tool                                                                   | Subscription |
| ------ | ---------------------------------------------------------------------- | ------------ |
| Codex  | [Codex CLI](https://developers.openai.com/codex/cli/)                  | ChatGPT      |
| Claude | [Claude Code](https://code.claude.com/docs/en/quickstart)              | Claude       |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/cli/getting-started) | Google       |

### 2. Download the app

Get `Majlis-1.2.1-universal.dmg` from the [releases page](https://github.com/Basel-brg/majlis/releases/latest). Open it and drag **Majlis** to **Applications**. It runs on Apple Silicon and Intel.

### 3. First launch

The app is not notarized by Apple, so the first launch shows a warning that macOS cannot verify it. To open it:

1. Open **System Settings → Privacy & Security**.
2. Scroll down and click **Open Anyway** next to Majlis.

Or in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Majlis.app
```

> Only download the DMG from this repository. Each release lists its SHA-256 checksum.

## How it works

```mermaid
flowchart LR
    Q[Your question] --> C1[Codex]
    Q --> C2[Claude]
    Q --> C3[Gemini]
    C1 & C2 & C3 --> D[Debate round<br/>each model critiques the others]
    D --> J[Summarizer]
    J --> M[Agreement map<br/>+ recommendation + strongest objection]
```

- Every CLI runs on your Mac. The question goes in through `stdin`, never a shell.
- The summarizer gets the replies shuffled and anonymised, so it can't favour one model.
- Every stance in the map points to a real reply. The app rejects made-up references.

## Privacy

- **No servers, no accounts.** Conversations stay on your Mac in `~/Library/Application Support/majlis-mac/`.
- **The app never stores keys or tokens.** You sign in with the providers' own tools.
- Questions go to the model providers under your own subscription terms.
- Hardened Electron: `sandbox`, `contextIsolation`, CSP and Fuses.

## Build from source

Requires Node 22.20 or newer:

```sh
git clone https://github.com/Basel-brg/majlis.git
cd majlis
npm ci
npm run build
npm start
```

| Command          | What it does                                               |
| ---------------- | ---------------------------------------------------------- |
| `npm run verify` | typecheck, lint, format, tests, build and the desktop test |
| `npm run dmg`    | builds `dist/Majlis-<version>-universal.dmg`               |
| `npm run probe`  | real call to each installed CLI (uses your quota)          |

**Stack:** Electron 45 · React 19 · TypeScript 6 · Vite 8 · zod 4 · `node:sqlite` · Playwright

## Links

- [Detailed guide (Arabic)](docs/GUIDE.md): every option and limit, execution and sandboxed checks.
- [Contributing](CONTRIBUTING.md) · [Agent rules](AGENTS.md) · [Third-party notices](THIRD_PARTY.md)

## Notes

- A personal project, not affiliated with OpenAI, Anthropic or Google. Names and logos belong to their owners.
- Every question uses your subscription quota: three models with one debate round and a summary is up to seven calls.
- Updates are manual: download the new version from the releases page.

## License

[PolyForm Strict 1.0.0](LICENSE.md): personal and noncommercial use only. Selling, commercial use, redistribution and publishing modified versions are not allowed. Contact the author for commercial use.
