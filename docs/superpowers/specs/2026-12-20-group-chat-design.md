# Design: Group Chat Mode (`محادثات القروب`) for Majlis

Date: 2026-12-20
Status: Approved (including Group Skill injection)

---

## 1. Intent & Why

Today, Majlis presents answers from `Codex`, `Claude`, and `Gemini` (`agy`) in side-by-side columns with optional critique rounds and an Agreement Map. That works well for structured comparisons, but when a user wants a natural, flowing multi-agent conversation — like a WhatsApp group where each model reads what the others just said and builds on it without repeating itself — side-by-side columns feel rigid and repetitive.

This feature adds **Group Chat (`قروب`)** as an independent conversation type alongside **Council (`مجلس`)**. All participants (the user and the active agents) speak in a single chronological chat timeline, each agent maintains a **persistent CLI session** across turns, and every reply is forwarded into the other agents' sessions when their turn arrives.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Independent conversation type (`group`) selectable when starting a new chat, clearly distinguished from `council` in the sidebar.
- Single WhatsApp-style chronological chat screen with distinct message bubbles per sender (`User`, `Codex`, `Claude`, `Gemini`), live streaming, "typing..." indicator, and elapsed time.
- **Sequential relay** per user message: agents reply one after another so each sees the previous agent's reply immediately; the group stops once every scheduled agent has replied once, waiting for the user's next message (preventing runaway quota burn).
- **Persistent CLI sessions** per agent per group chat (Approach B): each agent resumes its own CLI session and receives only the **delta** (other agents' replies since it last spoke + the user's new message) rather than resending the full transcript every time.
- **`@mention` support** (`@codex`, `@claude`, `@gemini` / `@agy`) via typing or quick-click chips above the composer: when mentioned, only the mentioned agent(s) reply (in mention order), while their replies remain in the shared group timeline for everyone else's next turn.
- **Reply / Quote** on any message bubble (user or agent), displayed like WhatsApp above the composer and inside the sent bubble, and passed explicitly to the replying agents.
- **On-demand Summary / Agreement Map** inside a group chat, reusing Majlis's existing blind judge and `AgreementMap` component.
- **Group Skill (`Skill`) activation:** Select an installed skill (auto-discovered `SKILL.md` from local skill folders) or pick a `SKILL.md` file manually; its instructions are injected once into each agent's persistent CLI session on its first turn (and re-injected on fallback/temporary runs) so all agents follow the same workflow (e.g. `brainstorming`) throughout the group chat.
- **Controls & resilience:** "Skip current agent" (abort current, continue to next), "Stop remaining" (abort current, cancel rest of turn), automatic continuation on single-agent error with a per-bubble Retry button, and automatic round-robin rotation of who speaks first (with an option to pin order).
- **Full compatibility with existing Majlis features:** project file attachments & worktree execution/review, `FTS5` search, Markdown export, decision log, temporary chats, backup/restore, dark/light themes, and Arabic (RTL) + English (LTR).

### Non-Goals
- Autonomous infinite agent-to-agent chatter without a user message.
- Cloud sync, remote servers, accounts, or storing provider API keys.
- Voice messages, media attachments beyond existing project text files, or multi-user networking.

### Anti-Goals (Failure Conditions)
- **Quota burn / infinite loops:** Agents must never trigger each other indefinitely without user input.
- **Privacy regression on temporary chats:** A temporary group chat (`temporary: true`) must NEVER store session IDs in Majlis or pass `--resume`. Codex uses `--ephemeral` and Claude uses `--no-session-persistence`. *(Agent call: since `agy` currently exposes no no-persistence CLI flag — same as existing Council mode — temporary group chats run `agy` without `--resume` and never save `chat.sessions.agy`, with a clear note in privacy/UI copy.)*
- **Brittle session lock-in:** If a CLI session file is deleted, expired, or the database is restored on another machine, the group chat must NOT break — it must seamlessly recover by starting a fresh session seeded with recent group history.
- **Security regressions:** Never weaken Electron `sandbox`, `contextIsolation`, CSP, IPC `senderFrame` validation, `shell: false`, `stdin`-only prompts, or read-only/sandbox CLI flags.

---

## 3. Constraints

- **No new external dependencies.** Build strictly on the approved stack (`Electron 45`, `React 19`, `TypeScript 6`, `zod 4`, `node:sqlite`).
- **Strict TypeScript & Zod validation:** No `any`, no `!`, no unchecked `as Type`. All new IPC payloads, CLI JSONL session events, and stored fields must be validated with `zod`.
- **Bilingual UI & RTL/LTR:** All UI strings must exist in Arabic and English (`tr(ar, en)`), using logical CSS (`inset-inline-*`, `margin-inline-*`, `text-align: start`).
- **Backwards-compatible SQLite storage:** Existing `council.sqlite` databases must open cleanly without data loss or destructive migrations.

---

## 4. Approaches Considered

### Approach A — Stateless CLI + Shared Transcript in `Chat`
Keep `engine.ts` completely stateless (`--ephemeral`, `--no-session-persistence`) and inject the shared group transcript (within `CONTEXT_BUDGET_CHARS`) on every turn.
- *Pros:* Maximum privacy (zero CLI disk state), zero CLI flag fragility, simplest recovery.
- *Cons:* Resends prior context on every turn; truncates older context in long group chats.

### Approach B — Persistent CLI Sessions (`--resume` / `session_id`) + Delta Forwarding *(Selected by User)*
Allow each agent in a non-temporary group chat to persist a CLI session ID and resume it on subsequent turns, sending only the **delta** of unseen messages (other agents' replies since its last turn + user's new message). Store group chats in the existing `chats` table via optional fields on `Chat` and `Turn`.
- *Pros:* True per-agent session memory across long conversations, lower repeated input tokens, directly matches the user's mental model ("each reply is sent into the other agents' sessions").
- *Cons:* CLI session files live in each provider's local CLI store (`~/.codex`, `~/.claude`, `~/.gemini`/agy), resume flags differ per CLI, and sessions can vanish after restore or cleanup.
- *Mitigations baked into design:*
  1. Temporary group chats (`temporary: true`) force stateless/ephemeral mode.
  2. If a resume call fails with a missing/invalid session error, automatically retry once with a fresh session seeded with the recent shared transcript (`CONTEXT_BUDGET_CHARS`) and update the stored session ID.
  3. Clear notice in UI/privacy docs that non-temporary group chats use local CLI sessions.

### Approach C — Separate `group_chats` SQLite Table + Stateless CLI
Store groups in a separate SQLite table with a `user_version=2` migration and duplicate IPC/search/backup/export pipelines.
- *Pros:* Physical data separation.
- *Cons:* High duplication of `FTS5` indexing, backup/restore, export, decisions, and project reviews with no user-facing benefit since group chats share all existing Majlis features.

---

## 5. Detailed Design Decisions

### 5.1 Data Model (`src/types.ts` & `src/main/schemas.ts`)
Extend existing `Chat` and `Turn` with optional backwards-compatible fields (no SQLite schema migration required since `chats.data` is JSON and `chatSchema` uses `.passthrough()`):

- `Chat`:
  - `kind?: 'council' | 'group'` (defaults to `'council'` when omitted).
  - `sessions?: Partial<Record<Id, { id: string; seenTurn: number }>>` — stores each agent's persisted CLI session ID and the index of the last turn whose messages that agent has already seen.
  - `groupOrder?: 'rotate' | 'fixed'` — whether general messages rotate the starting agent (default `'rotate'`) or keep fixed order.
  - `skill?: { name: string; content: string }` — optional skill instructions injected once into each agent's first session turn (capped at `MAX_SKILL_CHARS`, validated as safe UTF-8 text).
- `Turn`:
  - `mentions?: Id[]` — explicit agents targeted by `@mention` in this turn (empty/omitted = all active agents).
  - `order?: Id[]` — exact speaking order executed for this turn.
  - `quote?: { turn: number; author: 'user' | Id; excerpt: string }` — quoted message when the user uses Reply/Quote.
  - `stages: Reply[][]` — for group chats, `stages[0]` holds the ordered array of agent `Reply` objects for that turn (preserving full compatibility with `storage.ts` `FTS5` indexing, `extra.ts` Markdown export, `reviews.ts`, `decisions`, and `judgeRequest`).

### 5.2 Persistent CLI Sessions (`src/main/engine.ts` & `src/main/events.ts`)
Verified against the installed CLIs on macOS:
- **Codex (`codex`)**:
  - First turn (persistent): omit `--ephemeral`; keep `--ignore-user-config --disable shell_tool --disable unified_exec --skip-git-repo-check --sandbox read-only --json -`. Capture `thread_id` from the JSONL stream (`thread.started` event).
  - Resume turn: `codex exec resume --ignore-user-config --disable shell_tool --disable unified_exec --skip-git-repo-check -c sandbox_mode="read-only" --json [model/effort flags] <sessionId> -`.
- **Claude (`claude`)**:
  - First turn (persistent): omit `--no-session-persistence`; pass `--session-id <uuid>` (or capture `session_id` from the `stream-json` init/result event) alongside existing read-only/sandbox flags (`-p --tools '' --strict-mcp-config --disable-slash-commands --output-format stream-json --verbose --include-partial-messages`).
  - Resume turn: replace `--session-id` with `--resume <sessionId>`.
- **Gemini (`agy`)**:
  - First turn (persistent): keep existing `stream-json` + `--sandbox --disable-slash-commands` flags; capture conversation/session ID from the JSON stream.
  - Resume turn: append `--resume <conversationId>`.
- **Stable working directory for persistent sessions:** Some CLIs scope session lookup by `cwd` (e.g., Codex without `--all`). Use a dedicated empty directory under `app.getPath('userData')/group-cwd/<chatId>` (created `0o700`, kept empty) for persistent group runs, and clean it up when the chat is deleted. For `codex exec resume`, also pass `--all` if needed.
- **Session ID validation:** Validate all captured/stored session IDs with a strict regex (`/^[a-zA-Z0-9_-]{8,128}$/`) via `zod` before ever passing them as CLI arguments.
- **Fallback on resume failure:** If a resumed run fails with a session-not-found / invalid-session error, clear `chat.sessions[id]`, build a full-history catch-up prompt (bounded by `CONTEXT_BUDGET_CHARS`), and run once as a new persistent session.

### 5.3 Group Orchestration & Delta Prompts (`src/main/council.ts` & `src/main/session.ts`)
- **Mention parsing:** Parse `@codex`, `@claude`, `@gemini`, `@agy` (case-insensitive, word-boundary safe, ignoring code blocks or emails) into an ordered unique `Id[]` filtered to `config.active`.
- **Speaking order (`order`):**
  - If `mentions.length > 0`: speak in exact mention order.
  - Otherwise: start from `config.active`; if `chat.groupOrder !== 'fixed'`, rotate start index by `chat.turns.length % config.active.length`.
- **Sequential relay loop:**
  - Iterate through `order` one agent at a time.
  - For each agent `id`:
    - Build the **delta prompt**:
      - If resuming an existing session (`chat.sessions[id]` exists): include concise group-chat instructions + all completed replies from *other* agents in turns `(seenTurn .. currentTurn - 1)` + any earlier replies in `currentTurn` + the user's current message (+ `quote` block if present + attached project files if present).
      - If starting fresh (first turn, temporary chat, or fallback): include the shared group transcript up to `CONTEXT_BUDGET_CHARS` + earlier replies in `currentTurn` + the user's current message (+ `quote` + attached files).
      - Include concise group-chat tone instruction: reply concisely like a group chat, don't repeat what earlier participants already said, focus on additions or real disagreements unless the user asks for depth.
    - Stream updates live to renderer (`emit(chat, false)` throttled at 100ms).
    - On success: update `chat.sessions[id] = { id: returnedSessionId, seenTurn: currentTurnIndex }` (when not temporary) and emit/save.
    - On **Skip** (per-agent abort): mark that reply as skipped/stopped, do **not** set global `stopped`, and continue to the next agent in `order`.
    - On **Stop All**: abort current agent, set `stopped = true`, and cancel remaining agents in `order`.
    - On **Error / Quota / Timeout**: record the error on that agent's reply and automatically continue to the next agent in `order`.
- **Retry in group chat *(Agent call)*:** Retry is enabled on the **latest turn only** (matching existing `action` IPC and avoiding out-of-order divergence with persistent CLI sessions that already advanced to later turns). Retrying a failed bubble re-runs just that agent using the messages that preceded it in that latest turn.
- **On-demand Full-Conversation Summary / Agreement Map:** User clicks «لخّص القروب / خريطة اتفاق» (`Summarize Group / Agreement Map`) in the group header/footer → invokes `action('summary', id)` which runs a new multi-turn `groupJudgeRequest(chat)` over all completed replies across the group conversation (blind-shuffled with aliases, bounded by a total summary budget favoring the latest relevant turns, requiring at least 2 distinct agents to have replied across the conversation). Source refs use `turn:stage:id` so clicking any stance in `AgreementMap` scrolls to and highlights the exact bubble in the timeline. The resulting `judge` and `report` are stored on `lastOf(chat.turns)` so existing `FTS5` indexing and Markdown export work automatically.

### 5.4 User Interface (`src/renderer/`)
- **New Chat selector:** Allow starting either **مجلس / Council** or **قروب / Group** (e.g., segmented choice on the empty/new chat screen and quick buttons in the sidebar). Sidebar entries show a subtle badge/icon distinguishing group chats from councils.
- **New `GroupChat.tsx` component:**
  - Single vertical timeline of all turns in the chat (scrollable, auto-scrolling gently on new tokens unless user scrolled up).
  - User bubbles aligned to one side; agent bubbles aligned to the other side with agent avatar/brand, model name, elapsed time, token count, copy button, **Reply/Quote** button, and (on error) **Retry** button.
  - Quoted messages render as a compact WhatsApp-style left/right-bordered preview inside the bubble (clicking jumps to the original message).
  - Live typing indicator (`Codex يكتب الآن…`) for the currently speaking agent, with inline **تخطّي / Skip** and **إيقاف البقية / Stop** buttons.
  - Composer bar:
    - Quick-mention chips (`@Codex`, `@Claude`, `@Gemini`) that insert/toggle mentions.
    - Active quote preview bar (with `×` to cancel) when replying to a specific message.
    - Same project-files attachment button, temporary-chat toggle, and settings popover (including Round-Robin vs Fixed order toggle).
  - On-demand «لخّص القروب / Agreement Map» button in the group header/turn footer that renders `AgreementMap` when requested.

### 5.5 Existing Feature Integration
- **Project files & Reviews (`ProjectPanel`):** Works identically — user attaches files to a group message, models discuss them sequentially, and user can execute a plan in an isolated Git worktree and review diffs/tests.
- **Search (`FTS5`):** Already indexes `turn.question`, `turn.stages`, and `turn.report`. Clicking a search hit in a group chat opens the group chat and scrolls to the matching message.
- **Export & Decisions:** `transcript()` in `extra.ts` formats group chats cleanly as a chronological dialogue; `record` decision works on any group turn.
- **Deletion (`privacy.ts` / `restore.ts`):** Deleting a group chat or clearing history also removes its `group-cwd/<chatId>` directory.

---

## 6. Left to the Builder

- Exact visual styling, bubble colors, spacing, and animations in `src/renderer/style.css` (following existing design tokens and logical CSS properties).
- Exact JSONL event schema verification for `codex` (`thread.started`) and `agy` (conversation/session ID field) via a quick local CLI check before writing `events.ts` parsers.
- Exact keyboard shortcuts (e.g., `@` autocomplete popup vs simple mention chips + text parsing) and auto-scroll threshold details.
- Unit test coverage in `tests/` for mention parsing, round-robin ordering, delta prompt construction, session resume/fallback argument generation, and quote/group schema validation.
