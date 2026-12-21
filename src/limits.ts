// Named sizes and durations shared by the main process and the UI.

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const KIB = 1024

/** Longest question or plan the user can send. */
export const MAX_MESSAGE_CHARS = 16000
/** Room kept free for the quoted-excerpt wrapper when sharing to the council. */
export const MAX_SHARE_CHARS = MAX_MESSAGE_CHARS - 100
/** Longest private follow-up answer kept per message. */
export const MAX_SIDE_CHARS = 32000
/** Longest skill instructions (SKILL.md) injected into a group chat. */
export const MAX_SKILL_CHARS = 32000
/** Longest quoted excerpt when replying to a message in group chat. */
export const MAX_QUOTE_EXCERPT_CHARS = 400
/** Longest custom role instruction per agent in a group chat. */
export const MAX_ROLE_CHARS = 300
/** Maximum number of pinned messages per group chat. */
export const MAX_PINS = 20

/** Text file attachment limits (per file, total, and soft token warning threshold). */
export const MAX_ATTACHMENT_FILE_BYTES = 4 * 1024 * KIB
export const MAX_ATTACHMENT_TOTAL_BYTES = 8 * 1024 * KIB
export const SOFT_ATTACHMENT_WARN_BYTES = 256 * KIB
export const MAX_ATTACHMENT_FILES = 40

/** Image attachment limits (paste, drag-drop, and picker). */
export const MAX_IMAGES_PER_MESSAGE = 4
export const MAX_IMAGE_BYTES = 5 * 1024 * KIB
/** Maximum length for a renamed chat title. */
export const MAX_TITLE_CHARS = 120

/** Past questions and answers sent back to each model as context. */
export const CONTEXT_BUDGET_CHARS = 24000
/** Total reply budget sent to the summarizer for a full group conversation. */
export const GROUP_SUMMARY_BUDGET_CHARS = 24000
/** Part of each reply shown to the other models in a critique round. */
export const CRITIQUE_REPLY_CHARS = 10000
/** Part of each reply sent to the summarizer. */
export const SUMMARY_REPLY_CHARS = 8500
/** Part of the original answer sent with a private follow-up. */
export const FOLLOW_UP_ANSWER_CHARS = 30000

/** Default limit for one CLI run (adjustable in settings). */
export const DEFAULT_RUN_TIMEOUT_MS = 5 * MINUTE_MS
export const STATUS_TIMEOUT_MS = 18 * SECOND_MS
export const MODELS_TIMEOUT_MS = 10 * SECOND_MS
export const VERSION_TIMEOUT_MS = 6 * SECOND_MS
/** How long a discovered CLI path is reused before checking again. */
export const DISCOVERY_CACHE_MS = 2 * MINUTE_MS
/** Longest retry time copied from a CLI limit message; longer text is not shown. */
export const MAX_RETRY_TEXT_CHARS = 60
/** Tail of CLI stderr kept to explain a failure. */
export const STDERR_TAIL_CHARS = 3000

/** Project folder scan stops after this many entries or listed files. */
export const MAX_SCAN_ENTRIES = 30000
export const MAX_LISTED_FILES = 12000

/** Git commands and sandboxed test runs. */
export const GIT_TIMEOUT_MS = 90 * SECOND_MS
export const CHECKS_TIMEOUT_MS = 90 * SECOND_MS
export const CHECK_LOG_CHARS = 8000
export const SAVED_CHECK_LOG_CHARS = 7500

/** The temporary Terminal login script is deleted after this. */
export const LOGIN_SCRIPT_TTL_MS = 2 * MINUTE_MS
/** Diagnostics log is rotated past this size. */
export const LOG_ROTATE_BYTES = 256 * KIB

/** Code blocks longer than this are shown without highlighting. */
export const HIGHLIGHT_MAX_CHARS = 60000
export const COPY_FEEDBACK_MS = 2 * SECOND_MS
