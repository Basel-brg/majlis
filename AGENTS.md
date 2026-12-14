# AGENTS.md — Majlis (مجلس الموديلات)

Local macOS Electron app: one question goes to Codex CLI, Claude Code and Antigravity (`agy`) at once, they debate, and a judge summarises. Several agents (Codex, Claude Code) work on this repo — read this file first.

## Rules

- Reply to the user in Arabic when they write in Arabic; code, paths and identifiers stay in English.
- Discuss before building: every new feature, dependency or architecture change needs the user's explicit yes first.
- **Before saying "done": run `npm run verify` and report the real result.** Never edit, weaken or skip a test assertion to make it pass.
- Bug fixes: write a failing test first (`tests/*.test.mjs`), then fix.
- No `any`, no non-null `!`, no unchecked `as Type` — narrow with `zod` or type guards. Validate every IPC payload and every CLI/DB JSON with `zod`.
- No magic numbers: put durations and sizes in named constants.
- UI text must exist in Arabic and English (`tr('…', '…')`). Use logical CSS (`inset-inline-*`, `margin-inline-*`, `text-align: start`) so RTL and LTR both work.
- Never weaken Electron hardening (`sandbox`, `contextIsolation`, CSP, sender-frame checks, Fuses).
- CLIs are spawned with fixed argument lists, `shell: false`, read-only/sandbox flags and a timeout. Prompts go through stdin only.
- Never commit or log secrets. The app must never store provider tokens.

## Approved Stack

| Area          | Choice                                                            | Version                  |
| ------------- | ----------------------------------------------------------------- | ------------------------ |
| Runtime       | Node                                                              | 22.20                    |
| Shell         | Electron                                                          | 45.7.0                   |
| Build         | electron-vite / Vite                                              | 6.0.0 / 8.4.3            |
| UI            | React + plain CSS (no Tailwind)                                   | 19.3.1                   |
| Language      | TypeScript (strict, `noUncheckedIndexedAccess`)                   | 6.0.3                    |
| Validation    | zod                                                               | 4.6.7                    |
| Database      | `node:sqlite` + drizzle-orm, migrations via `PRAGMA user_version` | 0.45.4                   |
| Packaging     | electron-builder (universal, ad hoc signature, Fuses)             | 26.18.0                  |
| Lint / format | ESLint + typescript-eslint / Prettier                             | 9.39.5 / 8.76.0 / 3.10.3 |
| E2E           | Playwright (Electron)                                             | 1.66.0                   |

## Commands

```sh
npm ci                  # install
npm start               # run from source (after npm run build)
npm run verify          # typecheck → lint → format:check → test → build → test:desktop
npm run probe           # real call to each installed CLI (uses quota)
npm run dmg             # build dist/Majlis-<version>-universal.dmg
MAJLIS_CHECK_SANDBOX=1 npm test   # also run the sandbox-exec isolation test
```

`npm run dmg` builds in a temp folder outside `Documents`: iCloud/File Provider xattrs make `codesign` fail inside synced folders.

## Layout

- `src/main/` — Electron main process
  - `index.ts` window + IPC wiring · `services.ts`, `session.ts` app state
  - `engine.ts` discover and run the CLIs · `events.ts` decode CLI JSON streams · `errors.ts` user-facing limit messages · `locale.ts` main-process message language
  - `council.ts` debate prompts and judge · `catalog.ts` models per CLI · `connections.ts` login/status
  - `project.ts` file selection, review worktrees, apply · `checks.ts` sandboxed test runs · `reviews.ts`
  - `database.ts`, `storage.ts`, `history.ts`, `restore.ts`, `privacy.ts`, `diagnostics.ts` persistence, backup and logs
  - `schemas.ts` shared zod schemas
- `src/preload/index.ts` — typed `contextBridge` API (`window.majlis`)
- `src/renderer/` — React UI (`app.tsx`, `CouncilSetup.tsx`, `ProjectPanel.tsx`, `Extras.tsx`, `AgreementMap.tsx`, `ui.tsx`, `style.css`)
- `src/types.ts` — types shared by main and renderer
- `tests/` — node:test unit tests + `desktop.mjs` (Playwright, launches the real app)
- `scripts/package.mjs` — DMG packaging

## Out of scope

Accounts, servers, sync, auto-update, Apple notarization, storing provider API keys.
