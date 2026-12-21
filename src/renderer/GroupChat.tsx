import React, { useCallback, useEffect, useRef, useState } from 'react'
import type {
  Bridge,
  Chat,
  Config,
  GroupMode,
  GroupOrder,
  GroupRoles,
  GroupSkill,
  Id,
  ImageAttachment,
  ImageMime,
  PinnedMessage,
  Quote,
  Reply,
  SkillInfo,
  Snapshot,
  UsageMap,
  WorkspaceConfig,
  WorkspaceMode,
} from '../types'
import { textDir } from '../direction.ts'
import {
  COPY_FEEDBACK_MS,
  MAX_IMAGES_PER_MESSAGE,
  MAX_MESSAGE_CHARS,
  MAX_QUOTE_EXCERPT_CHARS,
  MAX_ROLE_CHARS,
  SOFT_ATTACHMENT_WARN_BYTES,
} from '../limits.ts'
import { AgreementMap } from './AgreementMap'
import { errorText } from './ProjectPanel'
import { Brand, Copy, StyledText, names, tr, useEscape } from './ui'

const MS_PER_SECOND = 1000
const FLASH_DURATION_MS = 1800
const AUTO_SCROLL_THRESHOLD_PX = 140
const CHAR_COUNTER_RATIO = 0.85
const BYTES_PER_KIB = 1024
const APPROX_BYTES_PER_TOKEN = 4000
const MAX_DISCUSSION_STAGES = 3
const MIN_REPLIES_FOR_ROUND = 2
const MAX_PREVIEW_FILES = 3
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

const MIME_EXT: Record<ImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function isImageMime(mime: string): mime is ImageMime {
  return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/gif'
}

function isImagePath(filePath: string): boolean {
  const dot = filePath.lastIndexOf('.')
  if (dot < 0) return false
  return IMAGE_EXTENSIONS.has(filePath.slice(dot).toLowerCase())
}

function formatKb(bytes: number): number {
  return Math.max(1, Math.round(bytes / BYTES_PER_KIB))
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read image data'))
        return
      }
      const comma = reader.result.indexOf(',')
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image file'))
    reader.readAsDataURL(file)
  })
}

const MENTION_TAG: Record<Id, string> = {
  codex: '@codex',
  claude: '@claude',
  agy: '@gemini',
}

const MENTION_REGEX: Record<Id, RegExp> = {
  codex: /(^|\s)@codex\b/i,
  claude: /(^|\s)@claude\b/i,
  agy: /(^|\s)@(gemini|agy)\b/i,
}

const modelName = (m: string) =>
  m === 'auto' ? tr('تلقائي', 'Automatic') : m.replace('gemini-4-', 'Gemini 4 ')

const isReady = (r: Reply) => !r.busy && !r.error && !!r.answer

function makeExcerpt(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length <= MAX_QUOTE_EXCERPT_CHARS
    ? compact
    : compact.slice(0, MAX_QUOTE_EXCERPT_CHARS - 1).trimEnd() + '…'
}

function hasMention(draft: string, id: Id): boolean {
  return MENTION_REGEX[id].test(draft)
}

function toggleMention(draft: string, id: Id): string {
  const tag = MENTION_TAG[id]
  if (hasMention(draft, id)) {
    const removePattern =
      id === 'agy' ? /(^|\s)@(?:gemini|agy)\b[ \t]*/gi : new RegExp(`(^|\\s)@${id}\\b[ \\t]*`, 'gi')
    return draft
      .replace(removePattern, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trimStart()
  }
  if (!draft.trim()) return tag + ' '
  return /\s$/.test(draft) ? `${draft}${tag} ` : `${draft} ${tag} `
}

function authorLabel(author: 'user' | Id): string {
  return author === 'user' ? tr('أنت', 'You') : names[author]
}

function quoteBubbleKey(quote: Quote): string {
  return quote.author === 'user' ? `${quote.turn}:user` : `${quote.turn}:0:${quote.author}`
}

function normalizeJumpKey(ref: string, lastTurnIndex: number): string {
  if (ref.endsWith(':user')) return ref
  const parts = ref.split(':')
  if (parts.length === 3) return ref
  if (parts.length === 2 && lastTurnIndex >= 0) return `${lastTurnIndex}:${ref}`
  return ref
}

function shortFileName(filePath: string): string {
  return filePath.split(/[\\/]/).at(-1) ?? filePath
}

function cleanRoles(roles: GroupRoles): GroupRoles {
  const next: GroupRoles = {}
  for (const key of ['codex', 'claude', 'agy'] as const) {
    const val = roles[key]?.trim()
    if (val) next[key] = val.slice(0, MAX_ROLE_CHARS)
  }
  return next
}

function countActiveRoles(roles: GroupRoles, activeIds: Id[]): number {
  return activeIds.filter((id) => Boolean(roles[id]?.trim())).length
}

function getRolePresets(): { label: string; roles: GroupRoles }[] {
  return [
    {
      label: tr('فريق هندسي', 'Engineering Team'),
      roles: {
        codex: tr(
          'معماري النظام — ركّز على البنية وقابلية التوسع والبساطة',
          'System architect — focus on architecture, scalability, and simplicity',
        ),
        claude: tr(
          'مراجع أمان وجودة — اكتشف المخاطر والثغرات والحالات الحدية',
          'Security & quality reviewer — catch risks, bugs, and edge cases',
        ),
        agy: tr(
          'منتج وتجربة مستخدم — ركّز على وضوح التدفق وسهولة الاستخدام',
          'Product & UX — focus on user flow clarity and usability',
        ),
      },
    },
    {
      label: tr('نقاش نقدي', 'Critical Review'),
      roles: {
        codex: tr(
          'مقترح الحل العملي — قدّم أبسط خطة قابلة للتنفيذ فوراً',
          'Pragmatic builder — propose the simplest shippable plan',
        ),
        claude: tr(
          'محامي الشيطان — تحدَّ الافتراضات وابحث عن نقاط الفشل',
          "Devil's advocate — challenge assumptions and failure modes",
        ),
        agy: tr(
          'موازن البدائل — قارن المفاضلات واقترح حلاً متوازناً',
          'Trade-off analyst — weigh alternatives and synthesize options',
        ),
      },
    },
  ]
}

function getBrainstormRoles(): GroupRoles {
  return {
    codex: tr(
      'مبتكر أفكار — اقترح زوايا جريئة وحلولاً غير تقليدية',
      'Idea generator — propose bold angles and unconventional solutions',
    ),
    claude: tr(
      'مطور الأفكار — ابنِ على أفكار الآخرين وحسّنها عملياً',
      'Idea builder — expand on others’ ideas and refine them practically',
    ),
    agy: tr(
      'ناقد بنّاء — اكشف نقاط القوة والفرص المخفية والمخاطر',
      'Constructive critic — spot strengths, hidden opportunities, and risks',
    ),
  }
}

function pickActiveRoles(roles: GroupRoles, activeIds: Id[]): GroupRoles {
  const next: GroupRoles = {}
  for (const id of activeIds) {
    const value = roles[id]
    if (value) next[id] = value
  }
  return next
}

type Props = {
  api: Bridge
  chat: Chat
  config: Config
  groupOrder: GroupOrder
  onGroupOrderChange: (order: GroupOrder) => void
  groupMode: GroupMode
  onGroupModeChange: (mode: GroupMode) => void
  groupRoles: GroupRoles
  onGroupRolesChange: (roles: GroupRoles) => void
  skill?: GroupSkill
  onSkillChange: (skill?: GroupSkill) => void
  quote?: Quote
  onQuoteChange: (quote?: Quote) => void
  draft: string
  onDraftChange: (text: string) => void
  busy: boolean
  now: number
  snap?: Snapshot
  images: ImageAttachment[]
  onAddImages: (imgs: ImageAttachment[]) => void
  onRemoveImage: (id: string) => void
  onResetSessions: () => void
  focusKey?: string
  newChatSwitcher?: React.ReactNode
  onOpenFiles: () => void
  onOpenSettings: () => void
  onOpenPlan: () => void
  onOpenSaveDecision: () => void
  onDeleteChat: () => void
  onExportChat: () => void
  onExportSpec: () => Promise<boolean>
  onToggleTemporary: (temporary: boolean) => void
  onSend: () => void
  onDiscuss: () => void
  onSummarize: () => void
  onRetry: (id: Id) => void
  onPin: (item: PinnedMessage) => void
  onAttachSnapshot: (snap: Snapshot) => void
  onClearSnapshot: () => void
  workspace?: WorkspaceConfig
  onWorkspaceModeChange: (mode: WorkspaceMode) => void
  onClearWorkspace: () => void
  onError: (msg: string) => void
}

export function WorkspaceBar({
  workspace,
  busy,
  onModeChange,
  onClear,
}: {
  workspace: WorkspaceConfig
  busy: boolean
  onModeChange: (mode: WorkspaceMode) => void
  onClear: () => void
}) {
  return (
    <div className="workspace-bar" role="region" aria-label={tr('مجلد العمل', 'Workspace folder')}>
      <span className="workspace-name" title={workspace.root}>
        <span aria-hidden="true">📁</span> <span dir="auto">{workspace.name}</span>
      </span>
      <div
        className="workspace-toggle"
        role="group"
        aria-label={tr('صلاحية الوصول للمجلد', 'Folder access mode')}
      >
        <button
          type="button"
          disabled={busy}
          className={workspace.mode === 'readonly' ? 'active' : ''}
          aria-pressed={workspace.mode === 'readonly'}
          onClick={() => onModeChange('readonly')}
        >
          {tr('قراءة فقط', 'Read-only')}
        </button>
        <button
          type="button"
          disabled={busy}
          className={workspace.mode === 'readwrite' ? 'mode-rw active' : 'mode-rw'}
          aria-pressed={workspace.mode === 'readwrite'}
          onClick={() => onModeChange('readwrite')}
        >
          {tr('قراءة وتعديل', 'Read & Edit')}
        </button>
      </div>
      <button
        type="button"
        className="copy workspace-clear"
        disabled={busy}
        aria-label={tr('إلغاء ربط المجلد', 'Unlink workspace folder')}
        title={tr('إلغاء ربط المجلد', 'Unlink workspace folder')}
        onClick={onClear}
      >
        ×
      </button>
    </div>
  )
}

function TypingDots() {
  return (
    <span className="typing-dots" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  )
}

function SkillPicker({
  api,
  activeSkill,
  hasStarted,
  onSelect,
  onClear,
  onClose,
}: {
  api: Bridge
  activeSkill?: GroupSkill
  hasStarted: boolean
  onSelect: (skill: GroupSkill) => void
  onClear: () => void
  onClose: () => void
}) {
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [picking, setPicking] = useState(false)
  const [err, setErr] = useState('')

  useEscape(onClose, !picking)

  const loadList = useCallback(async () => {
    setLoading(true)
    setErr('')
    try {
      const list = await api.listSkills()
      setSkills(list)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const filtered = skills.filter((s) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
  })

  const choose = async (path?: string) => {
    setPicking(true)
    setErr('')
    try {
      const loaded = await api.loadSkill(path)
      if (loaded) {
        onSelect(loaded)
        onClose()
      }
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setPicking(false)
    }
  }

  return (
    <div
      className="shade"
      role="dialog"
      aria-modal="true"
      aria-label={tr('اختيار Skill للقروب', 'Choose a group skill')}
      onClick={(e) => {
        if (e.target === e.currentTarget && !picking) onClose()
      }}
    >
      <div className="projectPanel skill-picker">
        <div className="top">
          <div>
            <h2>{tr('مهارات القروب (Skill)', 'Group Skills (SKILL.md)')}</h2>
            <small>
              {tr(
                'تُحقن تعليمات المهارة مرة واحدة في جلسة كل موديل ليلتزم جميع المشاركين بنفس أسلوب العمل.',
                'Skill instructions are injected once into each model session so all agents follow the same workflow.',
              )}
            </small>
          </div>
          <button disabled={picking} onClick={onClose}>
            {tr('إغلاق', 'Close')}
          </button>
        </div>

        {hasStarted && (
          <small className="skill-note">
            {tr(
              'ملاحظة: عند اختيار أو تغيير المهارة أثناء القروب، تُحقن المهارة الجديدة تلقائيًا في أول رسالة تالية لكل موديل.',
              'Note: Selecting or changing a skill mid-chat injects the new skill automatically on each agent’s next turn.',
            )}
          </small>
        )}

        <div className="skill-toolbar">
          <input
            className="search"
            type="search"
            placeholder={tr('ابحث باسم المهارة أو وصفها…', 'Filter skills by name or description…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button disabled={picking} onClick={() => void choose(undefined)}>
            {tr('اختيار ملف SKILL.md', 'Choose SKILL.md file')}
          </button>
          {activeSkill && (
            <button
              disabled={picking}
              onClick={() => {
                onClear()
                onClose()
              }}
            >
              {tr('إزالة المهارة', 'Clear skill')}
            </button>
          )}
        </div>

        {activeSkill && (
          <div className="skill-current">
            <small>{tr('المفعّلة حالياً:', 'Active skill:')}</small>
            <strong dir="ltr">{activeSkill.name}</strong>
          </div>
        )}

        {err && (
          <div className="skill-error">
            <p className="err">{err}</p>
            <button onClick={() => void loadList()}>{tr('إعادة المحاولة', 'Retry')}</button>
          </div>
        )}

        <div className="scroll skill-list">
          {loading ? (
            <div className="empty">
              <small>{tr('جارٍ البحث عن المهارات المحلية…', 'Scanning local skills…')}</small>
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty">
              <p>
                {skills.length === 0
                  ? tr('لم يُعثر على مهارات محلية.', 'No local skills found.')
                  : tr('لا توجد نتائج مطابقة للبحث.', 'No matching skills.')}
              </p>
              <small>
                {tr('يمكنك اختيار ملف SKILL.md مباشرة من الزر أعلاه.', 'You can pick a SKILL.md file above.')}
              </small>
            </div>
          ) : (
            filtered.map((s) => {
              const isSelected = activeSkill?.name === s.name
              return (
                <button
                  key={s.path}
                  className={isSelected ? 'skill-item active' : 'skill-item'}
                  disabled={picking}
                  onClick={() => void choose(s.path)}
                >
                  <div className="skill-item-head">
                    <span dir="ltr" className="skill-name">
                      {s.name}
                    </span>
                    {isSelected && <small>{tr('✓ مفعّلة', '✓ Active')}</small>}
                  </div>
                  {s.description && <small className="skill-desc">{s.description}</small>}
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

function RolesPicker({
  activeIds,
  roles,
  hasStarted,
  onSave,
  onClose,
}: {
  activeIds: Id[]
  roles: GroupRoles
  hasStarted: boolean
  onSave: (next: GroupRoles) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<GroupRoles>(() => ({ ...roles }))
  useEscape(onClose, true)

  const presets = getRolePresets()

  const applyPreset = (presetRoles: GroupRoles) => {
    const next: GroupRoles = {}
    for (const id of activeIds) {
      if (presetRoles[id]) next[id] = presetRoles[id]
    }
    setDraft(next)
  }

  return (
    <div
      className="shade"
      role="dialog"
      aria-modal="true"
      aria-label={tr('أدوار الأعضاء في القروب', 'Group team roles')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="projectPanel roles-picker">
        <div className="top">
          <div>
            <h2>{tr('أدوار الأعضاء', 'Team Roles')}</h2>
            <small>
              {tr(
                'حدّد دوراً أو تخصصاً لكل موديل ليلتزم به طوال النقاش.',
                'Assign a role or perspective to each agent for the group conversation.',
              )}
            </small>
          </div>
          <button onClick={onClose}>{tr('إغلاق', 'Close')}</button>
        </div>

        {hasStarted && (
          <small className="skill-note">
            {tr(
              'ملاحظة: تُحقن الأدوار المحدّثة تلقائياً في أول رسالة تالية لكل موديل.',
              'Note: Updated roles are injected automatically on each agent’s next turn.',
            )}
          </small>
        )}

        <div className="roles-presets" role="group" aria-label={tr('قوالب أدوار جاهزة', 'Role presets')}>
          {presets.map((preset) => (
            <button key={preset.label} type="button" onClick={() => applyPreset(preset.roles)}>
              {preset.label}
            </button>
          ))}
          <button type="button" onClick={() => setDraft({})}>
            {tr('مسح الكل', 'Clear all')}
          </button>
        </div>

        <div className="scroll roles-list">
          {activeIds.map((id) => {
            const val = draft[id] ?? ''
            return (
              <label key={id} className="role-row" htmlFor={`role-input-${id}`}>
                <div className="role-row-head">
                  <Brand id={id} />
                  <small className="char-count">
                    {val.length} / {MAX_ROLE_CHARS}
                  </small>
                </div>
                <input
                  id={`role-input-${id}`}
                  className="search role-input"
                  type="text"
                  dir={textDir(val)}
                  maxLength={MAX_ROLE_CHARS}
                  placeholder={tr(
                    'مثال: معماري النظام، مراجع أمان، ناقد تجربة مستخدم…',
                    'e.g., System architect, Security reviewer, UX critic…',
                  )}
                  value={val}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [id]: e.target.value }))}
                />
              </label>
            )
          })}
        </div>

        <div className="actions bottom">
          <button onClick={onClose}>{tr('إلغاء', 'Cancel')}</button>
          <button
            className="primary"
            onClick={() => {
              onSave(cleanRoles(draft))
              onClose()
            }}
          >
            {tr('حفظ الأدوار', 'Save roles')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function GroupChat({
  api,
  chat,
  config,
  groupOrder,
  onGroupOrderChange,
  groupMode,
  onGroupModeChange,
  groupRoles,
  onGroupRolesChange,
  skill,
  onSkillChange,
  quote,
  onQuoteChange,
  draft,
  onDraftChange,
  busy,
  now,
  snap,
  images,
  onAddImages,
  onRemoveImage,
  onResetSessions,
  focusKey,
  newChatSwitcher,
  onOpenFiles,
  onOpenSettings,
  onOpenPlan,
  onOpenSaveDecision,
  onDeleteChat,
  onExportChat,
  onExportSpec,
  onToggleTemporary,
  onSend,
  onDiscuss,
  onSummarize,
  onRetry,
  onPin,
  onAttachSnapshot,
  onClearSnapshot,
  workspace,
  onWorkspaceModeChange,
  onClearWorkspace,
  onError,
}: Props) {
  const [skillOpen, setSkillOpen] = useState(false)
  const [rolesOpen, setRolesOpen] = useState(false)
  const [pinsExpanded, setPinsExpanded] = useState(false)
  const [specSaved, setSpecSaved] = useState(false)
  const [usage, setUsage] = useState<UsageMap>()
  const [hoveredAgent, setHoveredAgent] = useState<Id>()
  const loadUsage = useCallback(() => {
    void api
      .usage()
      .then(setUsage)
      .catch(() => {})
  }, [api])
  useEffect(() => {
    if (!busy) loadUsage()
  }, [busy, loadUsage])
  const [exportingSpec, setExportingSpec] = useState(false)
  const [applyingPreset, setApplyingPreset] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [flashKey, setFlashKey] = useState('')
  const timelineRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bubbleRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const nearBottomRef = useRef(true)
  const flashTimerRef = useRef<number | undefined>(undefined)
  const specTimerRef = useRef<number | undefined>(undefined)
  const dragDepthRef = useRef(0)

  const registerBubble = (key: string) => (el: HTMLDivElement | null) => {
    if (el) bubbleRefs.current.set(key, el)
    else bubbleRefs.current.delete(key)
  }

  const jumpToBubble = useCallback(
    (ref: string) => {
      const key = normalizeJumpKey(ref, chat.turns.length - 1)
      const target = bubbleRefs.current.get(key)
      if (!target) return
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setFlashKey(key)
      if (flashTimerRef.current !== undefined) window.clearTimeout(flashTimerRef.current)
      flashTimerRef.current = window.setTimeout(() => {
        setFlashKey((current) => (current === key ? '' : current))
      }, FLASH_DURATION_MS)
    },
    [chat.turns.length],
  )

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== undefined) window.clearTimeout(flashTimerRef.current)
      if (specTimerRef.current !== undefined) window.clearTimeout(specTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (focusKey) {
      const frame = window.requestAnimationFrame(() => jumpToBubble(focusKey))
      return () => window.cancelAnimationFrame(frame)
    }
  }, [focusKey, jumpToBubble])

  useEffect(() => {
    const el = timelineRef.current
    if (!el || !nearBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [chat.turns, busy])

  const repliedAgents = new Set<Id>()
  let totalTokens = 0
  for (const turn of chat.turns) {
    for (const stage of turn.stages) {
      for (const r of stage) {
        if (isReady(r)) repliedAgents.add(r.id)
        if (typeof r.tokens === 'number' && r.tokens > 0) totalTokens += r.tokens
      }
    }
  }
  const hasAnySession = Object.keys(chat.sessions ?? {}).length > 0
  const canSummarize = !busy && repliedAgents.size >= MIN_REPLIES_FOR_ROUND
  const lastTurn = chat.turns.at(-1)
  const lastTurnIndex = chat.turns.length - 1
  const lastStageIndex = lastTurn ? lastTurn.stages.length - 1 : -1
  const lastStage = lastTurn?.stages[lastStageIndex] ?? []
  const lastStageReadyCount = lastStage.filter(isReady).length
  const canDiscuss =
    !busy &&
    Boolean(lastTurn) &&
    (lastTurn?.stages.length ?? 0) < MAX_DISCUSSION_STAGES &&
    lastStageReadyCount >= MIN_REPLIES_FOR_ROUND
  const hasReadyReply = !!lastTurn?.stages.flat().some(isReady)
  const activeSkill = skill
  const activeRoleCount = countActiveRoles(groupRoles, config.active)
  const pins = chat.pins ?? []
  const pinnedKeys = new Set(pins.map((p) => p.key))
  const latestPin = pins.at(-1)

  const busyReplies = lastStage.filter((r) => r.busy)
  const speaking = busyReplies[0]
  const spokenIds = new Set(lastStage.map((r) => r.id))
  const queued =
    groupMode === 'sequential' && lastStageIndex === 0
      ? (lastTurn?.order ?? []).filter((id) => !spokenIds.has(id))
      : []
  const isSummarizing = !!lastTurn?.judge?.busy

  const startReply = (q: Quote) => {
    onQuoteChange(q)
    textareaRef.current?.focus()
  }

  const handleMentionClick = (id: Id) => {
    onDraftChange(toggleMention(draft, id))
    textareaRef.current?.focus()
  }

  const handleSkip = () => {
    api.skip().catch((e) => onError(errorText(e)))
  }

  const handleStop = () => {
    api.stop().catch((e) => onError(errorText(e)))
  }

  const handleExportSpec = async () => {
    if (exportingSpec) return
    setExportingSpec(true)
    try {
      const saved = await onExportSpec()
      if (saved) {
        setSpecSaved(true)
        if (specTimerRef.current !== undefined) window.clearTimeout(specTimerRef.current)
        specTimerRef.current = window.setTimeout(() => setSpecSaved(false), COPY_FEEDBACK_MS)
      }
    } finally {
      setExportingSpec(false)
    }
  }

  const handlePickLoose = async () => {
    if (attaching) return
    setAttaching(true)
    try {
      const picked = await api.pickLooseFiles()
      if (picked) onAttachSnapshot(picked)
    } catch (e) {
      onError(errorText(e))
    } finally {
      setAttaching(false)
    }
  }

  const handlePickImages = async () => {
    if (busy || attaching) return
    if (images.length >= MAX_IMAGES_PER_MESSAGE) {
      onError(
        tr(
          `الحد الأقصى للصور في الرسالة الواحدة هو ${MAX_IMAGES_PER_MESSAGE}.`,
          `Maximum of ${MAX_IMAGES_PER_MESSAGE} images per message.`,
        ),
      )
      return
    }
    setAttaching(true)
    try {
      const picked = await api.pickImages()
      if (picked.length > 0) {
        const remaining = MAX_IMAGES_PER_MESSAGE - images.length
        onAddImages(picked.slice(0, remaining))
        if (picked.length > remaining) {
          onError(
            tr(
              `تم إرفاق أول ${remaining} صور فقط (الحد الأقصى ${MAX_IMAGES_PER_MESSAGE}).`,
              `Attached only the first ${remaining} images (max ${MAX_IMAGES_PER_MESSAGE}).`,
            ),
          )
        }
      }
    } catch (e) {
      onError(errorText(e))
    } finally {
      setAttaching(false)
    }
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items)
    const imageFiles: { file: File; mime: ImageMime }[] = []
    for (const item of items) {
      if (item.kind !== 'file' || !isImageMime(item.type)) continue
      const file = item.getAsFile()
      if (file) imageFiles.push({ file, mime: item.type })
    }
    if (!imageFiles.length) return
    e.preventDefault()
    if (busy || attaching) return
    const remaining = MAX_IMAGES_PER_MESSAGE - images.length
    if (remaining <= 0) {
      onError(
        tr(
          `الحد الأقصى للصور في الرسالة الواحدة هو ${MAX_IMAGES_PER_MESSAGE}.`,
          `Maximum of ${MAX_IMAGES_PER_MESSAGE} images per message.`,
        ),
      )
      return
    }
    const batch = imageFiles.slice(0, remaining)
    const dropped = imageFiles.length - batch.length
    setAttaching(true)
    void (async () => {
      try {
        const staged: ImageAttachment[] = []
        const stamp = Date.now()
        for (const [idx, entry] of batch.entries()) {
          const base64 = await readFileAsBase64(entry.file)
          const name = entry.file.name.trim() || `image-${stamp}-${idx + 1}.${MIME_EXT[entry.mime]}`
          staged.push(await api.stageImage({ name, mime: entry.mime, base64 }))
        }
        if (staged.length > 0) onAddImages(staged)
        if (dropped > 0) {
          onError(
            tr(
              `تم إرفاق أول ${remaining} صور فقط (الحد الأقصى ${MAX_IMAGES_PER_MESSAGE}).`,
              `Attached only the first ${remaining} images (max ${MAX_IMAGES_PER_MESSAGE}).`,
            ),
          )
        }
      } catch (err) {
        onError(errorText(err))
      } finally {
        setAttaching(false)
      }
    })()
  }

  const applyBrainstormPreset = async () => {
    if (busy || applyingPreset) return
    setApplyingPreset(true)
    try {
      onGroupModeChange('sequential')
      onGroupOrderChange('rotate')
      onGroupRolesChange(pickActiveRoles(getBrainstormRoles(), config.active))
      try {
        const skills = await api.listSkills()
        const match =
          skills.find((s) => s.name.toLowerCase() === 'brainstorming') ??
          skills.find((s) => s.name.toLowerCase().includes('brainstorm'))
        if (match) {
          const loaded = await api.loadSkill(match.path)
          if (loaded) onSkillChange(loaded)
        }
      } catch {
        // Optional auto-load: ignore missing local skill directories.
      }
      textareaRef.current?.focus()
    } finally {
      setApplyingPreset(false)
    }
  }

  const applyReviewPreset = () => {
    if (busy || applyingPreset) return
    const engineering = getRolePresets()[0]
    onGroupModeChange('sequential')
    onGroupRolesChange(engineering ? pickActiveRoles(engineering.roles, config.active) : {})
    textareaRef.current?.focus()
  }

  const applyParallelPreset = () => {
    if (busy || applyingPreset) return
    onGroupModeChange('parallel')
    onGroupRolesChange({})
    textareaRef.current?.focus()
  }

  const hasDraggedFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    if (busy || attaching) return
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => api.getFilePath(f))
      .filter((p) => p.length > 0)
    if (!paths.length) return
    const imagePaths = paths.filter(isImagePath)
    const filePaths = paths.filter((p) => !isImagePath(p))
    setAttaching(true)
    const tasks: Promise<void>[] = []
    if (imagePaths.length > 0) {
      const remaining = MAX_IMAGES_PER_MESSAGE - images.length
      if (remaining <= 0) {
        onError(
          tr(
            `الحد الأقصى للصور في الرسالة الواحدة هو ${MAX_IMAGES_PER_MESSAGE}.`,
            `Maximum of ${MAX_IMAGES_PER_MESSAGE} images per message.`,
          ),
        )
      } else {
        const batch = imagePaths.slice(0, remaining)
        tasks.push(
          api.stageImageFiles(batch).then((staged) => {
            if (staged.length > 0) onAddImages(staged)
            if (imagePaths.length > remaining) {
              onError(
                tr(
                  `تم إرفاق أول ${remaining} صور فقط (الحد الأقصى ${MAX_IMAGES_PER_MESSAGE}).`,
                  `Attached only the first ${remaining} images (max ${MAX_IMAGES_PER_MESSAGE}).`,
                ),
              )
            }
          }),
        )
      }
    }
    if (filePaths.length > 0) {
      tasks.push(api.attachFiles(filePaths).then((attached) => onAttachSnapshot(attached)))
    }
    if (!tasks.length) {
      setAttaching(false)
      return
    }
    Promise.all(tasks)
      .catch((err) => onError(errorText(err)))
      .finally(() => setAttaching(false))
  }

  const showCharCount = draft.length >= Math.floor(MAX_MESSAGE_CHARS * CHAR_COUNTER_RATIO)
  const snapKb = snap ? Math.max(1, Math.round(snap.bytes / BYTES_PER_KIB)) : 0
  const snapTokens = snap ? Math.max(1, Math.round(snap.bytes / APPROX_BYTES_PER_TOKEN)) : 0
  const snapWarn = Boolean(snap && snap.bytes > SOFT_ATTACHMENT_WARN_BYTES)

  return (
    <section
      className={dragActive ? 'group-chat is-drag-over' : 'group-chat'}
      aria-label={tr('محادثة القروب', 'Group chat')}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragActive && (
        <div className="drop-overlay" aria-live="polite">
          <div className="drop-overlay-card">
            <span aria-hidden="true">📎</span>
            <strong>
              {tr(
                'أفلت الصور أو الملفات هنا لإرفاقها (صور، كود، نصوص، PDF، DOCX)',
                'Drop images or files here to attach (images, code, text, PDF, DOCX)',
              )}
            </strong>
          </div>
        </div>
      )}

      {skillOpen && (
        <SkillPicker
          api={api}
          activeSkill={activeSkill}
          hasStarted={chat.turns.length > 0}
          onSelect={(loaded) => onSkillChange(loaded)}
          onClear={() => onSkillChange(undefined)}
          onClose={() => setSkillOpen(false)}
        />
      )}

      {rolesOpen && (
        <RolesPicker
          activeIds={config.active}
          roles={groupRoles}
          hasStarted={chat.turns.length > 0}
          onSave={onGroupRolesChange}
          onClose={() => setRolesOpen(false)}
        />
      )}

      <div className="group-header">
        <div className="group-title-block">
          <div className="group-title-row">
            <h1 className="group-title" dir={textDir(chat.title || '')}>
              {chat.title || tr('قروب جديد', 'New group')}
            </h1>
            {totalTokens > 0 && (
              <span
                className="tokens-badge"
                dir="ltr"
                title={tr('إجمالي التوكنات المستخدمة في القروب', 'Total tokens used in this group')}
              >
                ~{totalTokens.toLocaleString()} tokens
              </span>
            )}
            {activeSkill && (
              <span className="skill-badge">
                <button
                  className="skill-badge-btn"
                  disabled={busy}
                  title={tr('تغيير المهارة المفعّلة', 'Change active skill')}
                  onClick={() => setSkillOpen(true)}
                >
                  <span aria-hidden="true">✦</span> <span dir="ltr">{activeSkill.name}</span>
                </button>
                {!busy && (
                  <button
                    className="skill-badge-clear"
                    aria-label={tr('إزالة المهارة', 'Clear skill')}
                    onClick={() => onSkillChange(undefined)}
                  >
                    ×
                  </button>
                )}
              </span>
            )}
          </div>
          <div className="group-participants" aria-label={tr('المشاركون', 'Participants')}>
            {config.active.map((id) => {
              const role = groupRoles[id]?.trim()
              const hasSession = Boolean(chat.sessions?.[id]?.id)
              const sessionLabel = hasSession
                ? tr('جلسة مستمرة', 'Persistent session active')
                : tr('جلسة جديدة', 'New session')
              const info = usage?.[id]
              const choice = config.choices[id]
              const agentTokens = chat.turns.reduce(
                (sum, t) =>
                  sum + t.stages.flat().reduce((s, r) => s + (r.id === id ? (r.tokens ?? 0) : 0), 0),
                0,
              )
              const formatReset = (iso?: string) => {
                if (!iso) return ''
                const d = new Date(iso)
                if (Number.isNaN(d.getTime())) return ''
                return d.toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              }
              return (
                <span
                  key={id}
                  className={`participant-pill pill-${id}`}
                  onMouseEnter={() => {
                    setHoveredAgent(id)
                    loadUsage()
                  }}
                  onMouseLeave={() => setHoveredAgent((cur) => (cur === id ? undefined : cur))}
                >
                  <span
                    className={hasSession ? 'session-dot session-live' : 'session-dot'}
                    title={sessionLabel}
                    aria-label={sessionLabel}
                  />
                  <Brand id={id} />
                  {role && (
                    <span className="role-tag" dir={textDir(role)} title={role}>
                      {role}
                    </span>
                  )}
                  {hoveredAgent === id && (
                    <div className="quota-popover" role="tooltip">
                      <div className="quota-head">
                        <strong>{names[id]}</strong>
                        <small>{sessionLabel}</small>
                      </div>
                      <small className="quota-meta">
                        {modelName(choice.model)}
                        {choice.effort !== 'auto' ? ` · ${choice.effort}` : ''}
                        {agentTokens > 0 ? ` · ~${agentTokens.toLocaleString()} tokens` : ''}
                      </small>
                      {info?.available ? (
                        <div className="quota-bars">
                          {info.fiveHour && (
                            <div className="quota-row">
                              <div className="quota-label">
                                <span>{tr('حد الـ 5 ساعات', '5-hour limit')}</span>
                                <strong>{info.fiveHour.remainingPct}%</strong>
                              </div>
                              <div className="quota-track">
                                <div
                                  className="quota-fill"
                                  style={{ width: `${info.fiveHour.remainingPct}%` }}
                                />
                              </div>
                              {info.fiveHour.resetAt && (
                                <small className="quota-reset">
                                  {tr('يتجدد:', 'Resets:')} {formatReset(info.fiveHour.resetAt)}
                                </small>
                              )}
                            </div>
                          )}
                          {info.weekly && (
                            <div className="quota-row">
                              <div className="quota-label">
                                <span>{tr('الحد الأسبوعي', 'Weekly limit')}</span>
                                <strong>{info.weekly.remainingPct}%</strong>
                              </div>
                              <div className="quota-track">
                                <div
                                  className="quota-fill"
                                  style={{ width: `${info.weekly.remainingPct}%` }}
                                />
                              </div>
                              {info.weekly.resetAt && (
                                <small className="quota-reset">
                                  {tr('يتجدد:', 'Resets:')} {formatReset(info.weekly.resetAt)}
                                </small>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <small className="quota-note">
                          {info?.note ?? tr('جارٍ فحص الحصة…', 'Checking quota…')}
                        </small>
                      )}
                    </div>
                  )}
                </span>
              )
            })}
          </div>
        </div>

        <div className="group-controls">
          <button
            disabled={busy}
            className={groupMode === 'parallel' ? 'active' : ''}
            aria-pressed={groupMode === 'parallel'}
            title={
              groupMode === 'parallel'
                ? tr(
                    'يرد جميع الموديلات بالتوازي في نفس اللحظة لسرعة أعلى. اضغط للوضع المتتابع.',
                    'All agents reply in parallel for faster answers. Click for sequential relay.',
                  )
                : tr(
                    'يرد الموديلات بالتتابع ليقرأ كل واحد رد سابقه. اضغط للوضع المتوازي.',
                    'Agents reply sequentially so each reads previous answers. Click for parallel mode.',
                  )
            }
            onClick={() => onGroupModeChange(groupMode === 'sequential' ? 'parallel' : 'sequential')}
          >
            {groupMode === 'parallel' ? tr('⇉ متوازي', '⇉ Parallel') : tr('↦ متتابع', '↦ Sequential')}
          </button>

          <button
            disabled={busy}
            className={groupOrder === 'rotate' ? 'active' : ''}
            aria-pressed={groupOrder === 'rotate'}
            title={
              groupOrder === 'rotate'
                ? tr(
                    'يتبدل الموديل البادئ تلقائياً مع كل رسالة. اضغط للترتيب الثابت.',
                    'Starting agent rotates automatically each turn. Click for fixed order.',
                  )
                : tr(
                    'يبدأ الموديلات بترتيب ثابت كل مرة. اضغط للتدوير التلقائي.',
                    'Agents reply in fixed order each turn. Click for auto-rotate.',
                  )
            }
            onClick={() => onGroupOrderChange(groupOrder === 'rotate' ? 'fixed' : 'rotate')}
          >
            {groupOrder === 'rotate'
              ? tr('↻ تدوير تلقائي', '↻ Auto-rotate')
              : tr('≡ ترتيب ثابت', '≡ Fixed order')}
          </button>

          <button
            disabled={busy}
            className={activeRoleCount > 0 ? 'active' : ''}
            onClick={() => setRolesOpen(true)}
          >
            {tr('أدوار الأعضاء', 'Roles')}
            {activeRoleCount > 0 && <span className="role-count">{activeRoleCount}</span>}
          </button>

          <button disabled={busy} onClick={() => setSkillOpen(true)}>
            {activeSkill ? tr('✦ Skill', '✦ Skill') : tr('＋ Skill', '＋ Skill')}
          </button>

          <button
            disabled={!canSummarize}
            title={
              repliedAgents.size < 2
                ? tr(
                    'يلزم رد مشاركين اثنين على الأقل لتلخيص القروب',
                    'At least 2 agents must reply before summarizing',
                  )
                : tr('مقارنة وتلخيص كل ردود القروب', 'Compare and summarize all group replies')
            }
            onClick={onSummarize}
          >
            {tr('لخّص القروب', 'Summarize group')}
          </button>
        </div>
      </div>

      {chat.turns.length > 0 && (
        <div className="utility group-utility">
          {canDiscuss && <button onClick={onDiscuss}>{tr('⇄ جولة تعقيب', '⇄ Discuss round')}</button>}
          {!chat.temporary && hasReadyReply && (
            <button disabled={busy} className="execute" onClick={onOpenPlan}>
              {tr('اعتماد خطة التنفيذ', 'Review plan')}
            </button>
          )}
          {!chat.temporary && (
            <button disabled={busy} onClick={onOpenSaveDecision}>
              {tr('◇ حفظ القرار', '◇ Save decision')}
            </button>
          )}
          {chat.id && !chat.temporary && hasAnySession && (
            <button disabled={busy} onClick={onResetSessions}>
              {tr('↺ تصفير الجلسات', '↺ Reset sessions')}
            </button>
          )}
          <button disabled={busy || exportingSpec || !chat.id} onClick={() => void handleExportSpec()}>
            {specSaved ? tr('✓ تم الحفظ', '✓ Saved') : tr('▤ حفظ كـ Spec', '▤ Save Spec')}
          </button>
          <button disabled={busy} onClick={onExportChat}>
            {tr('↗ تصدير المحادثة', '↗ Export conversation')}
          </button>
          {!chat.temporary && (
            <button disabled={busy} onClick={onDeleteChat}>
              {tr('حذف', 'Delete')}
            </button>
          )}
        </div>
      )}

      {latestPin && (
        <div className="pin-bar" role="region" aria-label={tr('الرسائل المثبتة', 'Pinned messages')}>
          <div className="pin-bar-main">
            <button
              type="button"
              className="pin-jump"
              title={tr('الانتقال إلى الرسالة المثبتة', 'Jump to pinned message')}
              onClick={() => jumpToBubble(latestPin.key)}
            >
              <span className="pin-icon" aria-hidden="true">
                📌
              </span>
              <span className="pin-author">{authorLabel(latestPin.author)}</span>
              <span className="pin-excerpt" dir={textDir(latestPin.excerpt)}>
                {latestPin.excerpt}
              </span>
            </button>
            <div className="pin-bar-actions">
              {pins.length > 1 && (
                <button
                  type="button"
                  className="pin-toggle"
                  aria-expanded={pinsExpanded}
                  onClick={() => setPinsExpanded((v) => !v)}
                >
                  {pinsExpanded ? tr('إخفاء', 'Hide') : tr(`${pins.length} مثبتة`, `${pins.length} pinned`)}
                </button>
              )}
              <button
                type="button"
                className="pin-remove"
                disabled={busy}
                aria-label={tr('إلغاء تثبيت الرسالة', 'Unpin message')}
                onClick={() => onPin(latestPin)}
              >
                ×
              </button>
            </div>
          </div>

          {pinsExpanded && pins.length > 1 && (
            <div className="pin-list">
              {[...pins].reverse().map((pin) => (
                <div className="pin-item" key={pin.key}>
                  <button
                    type="button"
                    className="pin-jump"
                    onClick={() => {
                      jumpToBubble(pin.key)
                      setPinsExpanded(false)
                    }}
                  >
                    <span className="pin-author">{authorLabel(pin.author)}</span>
                    <span className="pin-excerpt" dir={textDir(pin.excerpt)}>
                      {pin.excerpt}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="pin-remove"
                    disabled={busy}
                    aria-label={tr('إلغاء تثبيت الرسالة', 'Unpin message')}
                    onClick={() => onPin(pin)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {chat.temporary && (
        <small className="group-temp-note">
          {tr(
            'قروب مؤقت · يختفي عند مغادرته. Codex يعمل بوضع مؤقت وClaude بلا حفظ جلسة؛ agy يعمل دون --resume ولا يُحفظ معرّفه في المجلس.',
            'Temporary group · cleared on leaving. Codex runs ephemeral and Claude without session persistence; agy runs without --resume and its ID is never saved in Majlis.',
          )}
        </small>
      )}

      <div
        className="group-timeline"
        ref={timelineRef}
        onScroll={(e) => {
          const el = e.currentTarget
          nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < AUTO_SCROLL_THRESHOLD_PX
        }}
      >
        {chat.turns.length === 0 ? (
          <div className="group-empty">
            {newChatSwitcher}
            <h2>{tr('ابدأ نقاشاً في القروب', 'Start a group discussion')}</h2>
            <p>
              {tr(
                'يرد المشاركون بالتتابع ليقرأ كل موديل ما قاله الآخرون ويبني عليه مباشرة. استخدم @ لتوجيه السؤال أو اختر Skill لتوحيد أسلوب العمل.',
                'Agents reply one after another so each reads what others said and builds on it. Use @mentions to target specific agents or attach a Skill.',
              )}
            </p>
            <div className="preset-grid" role="group" aria-label={tr('قوالب جاهزة للقروب', 'Group presets')}>
              <button
                type="button"
                className="preset-card"
                disabled={busy || applyingPreset}
                onClick={() => void applyBrainstormPreset()}
              >
                <span className="preset-title">{tr('💡 غرفة عصف ذهني', '💡 Brainstorming Room')}</span>
                <small>
                  {tr(
                    'متتابع · تدوير تلقائي · أدوار إبداعية (+Skill محلي)',
                    'Sequential · Auto-rotate · Creative roles (+local skill)',
                  )}
                </small>
              </button>
              <button
                type="button"
                className="preset-card"
                disabled={busy || applyingPreset}
                onClick={applyReviewPreset}
              >
                <span className="preset-title">{tr('🛡 مراجعة كود وأمان', '🛡 Code & Security Review')}</span>
                <small>
                  {tr(
                    'متتابع · فريق هندسي (معماري، أمان، منتج)',
                    'Sequential · Engineering team (Architect, Security, UX)',
                  )}
                </small>
              </button>
              <button
                type="button"
                className="preset-card"
                disabled={busy || applyingPreset}
                onClick={applyParallelPreset}
              >
                <span className="preset-title">
                  {tr('⚡ مقارنة سريعة متوازية', '⚡ Quick Parallel Compare')}
                </span>
                <small>
                  {tr(
                    'متوازي · بلا أدوار · ردود فورية جنباً إلى جنب',
                    'Parallel · No roles · Fast side-by-side answers',
                  )}
                </small>
              </button>
            </div>
            <label className="temporary">
              <input
                type="checkbox"
                checked={!!chat.temporary}
                onChange={(e) => onToggleTemporary(e.target.checked)}
              />
              {tr(' قروب مؤقت (بلا حفظ جلسات محلية)', ' Temporary group (no persisted sessions)')}
            </label>
            <small>
              {tr(
                'في القروبات غير المؤقتة يحتفظ كل موديل بجلسة CLI محلية، ولا يُرسل إلا الجديد في كل جولة.',
                'Non-temporary groups keep a local CLI session per agent and forward only new messages each turn.',
              )}
            </small>
          </div>
        ) : (
          chat.turns.map((turn, turnIndex) => {
            const userKey = `${turnIndex}:user`
            const isUserPinned = pinnedKeys.has(userKey)
            const isLatestTurn = turnIndex === lastTurnIndex
            return (
              <div className="group-turn" key={chat.id + ':turn:' + turnIndex}>
                <div
                  className={`bubble bubble-user${flashKey === userKey ? ' bubble-flash' : ''}`}
                  data-bubble-key={userKey}
                  ref={registerBubble(userKey)}
                >
                  <div className="bubble-head">
                    <span className="bubble-author">{tr('أنت', 'You')}</span>
                    <div className="bubble-tools">
                      <button
                        type="button"
                        className={isUserPinned ? 'copy pin-btn pinned' : 'copy pin-btn'}
                        disabled={busy || !chat.id}
                        aria-pressed={isUserPinned}
                        title={
                          isUserPinned
                            ? tr('إلغاء التثبيت', 'Unpin message')
                            : tr('تثبيت الرسالة', 'Pin message')
                        }
                        onClick={() =>
                          onPin({
                            key: userKey,
                            turn: turnIndex,
                            author: 'user',
                            excerpt: makeExcerpt(turn.question),
                          })
                        }
                      >
                        {isUserPinned ? tr('إلغاء التثبيت', 'Unpin') : tr('📌 تثبيت', '📌 Pin')}
                      </button>
                      <button
                        className="copy"
                        onClick={() =>
                          startReply({
                            turn: turnIndex,
                            author: 'user',
                            excerpt: makeExcerpt(turn.question),
                          })
                        }
                      >
                        {tr('رد', 'Reply')}
                      </button>
                      <Copy text={turn.question} />
                    </div>
                  </div>

                  {turn.quote &&
                    (() => {
                      const q = turn.quote
                      return (
                        <button
                          className="quote-box"
                          title={tr('الانتقال إلى الرسالة الأصلية', 'Jump to original message')}
                          onClick={() => jumpToBubble(quoteBubbleKey(q))}
                        >
                          <span className="quote-author">{authorLabel(q.author)}</span>
                          <span className="quote-excerpt" dir={textDir(q.excerpt)}>
                            {q.excerpt}
                          </span>
                        </button>
                      )
                    })()}

                  {turn.attachment && (
                    <small className="bubble-attachment" title={turn.attachment.paths.join(' · ')}>
                      {tr('ملفات مرفقة ·', 'Attached ·')} {turn.attachment.name} (
                      {turn.attachment.paths.length})
                    </small>
                  )}

                  {turn.images && turn.images.length > 0 && (
                    <div className="bubble-images" aria-label={tr('الصور المرفقة', 'Attached images')}>
                      {turn.images.map((img) => (
                        <span key={img.id} className="bubble-image-chip" title={img.name} dir="ltr">
                          {`🖼 ${img.name} · ${formatKb(img.bytes)} KB`}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="bubble-body" dir={textDir(turn.question)}>
                    <StyledText text={turn.question} />
                  </div>

                  {turn.mentions && turn.mentions.length > 0 && (
                    <small className="bubble-mentions">
                      {tr('موجّهة إلى:', 'Targeted:')} {turn.mentions.map((id) => names[id]).join(' · ')}
                    </small>
                  )}
                </div>

                {turn.stages.map((stageReplies, stageIdx) => {
                  const isLatestStage = isLatestTurn && stageIdx === turn.stages.length - 1
                  return (
                    <React.Fragment key={`${chat.id}:turn:${turnIndex}:stage:${stageIdx}`}>
                      {stageIdx > 0 && (
                        <div className="stage-divider" role="separator">
                          <span>{tr(`جولة تعقيب ${stageIdx}`, `Discussion round ${stageIdx}`)}</span>
                        </div>
                      )}
                      {stageReplies.map((r) => {
                        const key = `${turnIndex}:${stageIdx}:${r.id}`
                        const isAgentPinned = pinnedKeys.has(key)
                        const choice = turn.config.choices[r.id]
                        const role = groupRoles[r.id]?.trim()
                        const seconds = Math.max(0, (r.elapsed ?? now - r.start) / MS_PER_SECOND).toFixed(1)
                        return (
                          <div
                            key={key}
                            className={`bubble bubble-agent bubble-${r.id}${flashKey === key ? ' bubble-flash' : ''}`}
                            data-bubble-key={key}
                            ref={registerBubble(key)}
                          >
                            <div className="bubble-head">
                              <div className="bubble-meta">
                                <Brand id={r.id} />
                                {role && (
                                  <span className="role-tag" dir={textDir(role)} title={role}>
                                    {role}
                                  </span>
                                )}
                                <small dir="ltr">
                                  {modelName(choice.model)} · {modelName(choice.effort)}
                                </small>
                                <small className="bubble-stats">
                                  {seconds} {tr('ث', 's')}
                                  {r.tokens ? ` · ${r.tokens} ${tr('توكن', 'tokens')}` : ''}
                                </small>
                              </div>
                              <div className="bubble-tools">
                                {r.answer && !r.busy && (
                                  <>
                                    <button
                                      type="button"
                                      className={isAgentPinned ? 'copy pin-btn pinned' : 'copy pin-btn'}
                                      disabled={busy || !chat.id}
                                      aria-pressed={isAgentPinned}
                                      title={
                                        isAgentPinned
                                          ? tr('إلغاء التثبيت', 'Unpin message')
                                          : tr('تثبيت الرسالة', 'Pin message')
                                      }
                                      onClick={() =>
                                        onPin({
                                          key,
                                          turn: turnIndex,
                                          author: r.id,
                                          excerpt: makeExcerpt(r.answer),
                                        })
                                      }
                                    >
                                      {isAgentPinned
                                        ? tr('إلغاء التثبيت', 'Unpin')
                                        : tr('📌 تثبيت', '📌 Pin')}
                                    </button>
                                    <button
                                      className="copy"
                                      onClick={() =>
                                        startReply({
                                          turn: turnIndex,
                                          author: r.id,
                                          excerpt: makeExcerpt(r.answer),
                                        })
                                      }
                                    >
                                      {tr('رد', 'Reply')}
                                    </button>
                                    <Copy text={r.answer} />
                                  </>
                                )}
                                {r.error && isLatestStage && !busy && (
                                  <button className="copy" onClick={() => onRetry(r.id)}>
                                    {tr('إعادة', 'Retry')}
                                  </button>
                                )}
                              </div>
                            </div>

                            {r.busy && !r.answer ? (
                              <div className="typing-line">
                                <TypingDots />
                                <small>{tr('يكتب الآن…', 'Typing…')}</small>
                              </div>
                            ) : r.answer ? (
                              <div className="bubble-body" dir={textDir(r.answer)}>
                                <StyledText text={r.answer} />
                                {r.busy && <i className="stream-cursor"> ▍</i>}
                              </div>
                            ) : null}

                            {r.error && <p className="err">{r.error}</p>}
                          </div>
                        )
                      })}
                    </React.Fragment>
                  )
                })}

                {turn.notice && (
                  <div className="group-notice">
                    <small>{turn.notice}</small>
                  </div>
                )}

                {(turn.judge || turn.report) && (
                  <div className="group-map">
                    <AgreementMap
                      t={turn}
                      chat={chat}
                      view={() => {}}
                      focus={() => {}}
                      onJump={jumpToBubble}
                    />
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {busy && (
        <div className="group-live-bar" role="status" aria-live="polite">
          <div className="live-status">
            <TypingDots />
            {isSummarizing ? (
              <small>{tr('جارٍ تلخيص القروب…', 'Summarizing group…')}</small>
            ) : busyReplies.length > 1 ? (
              <small>
                {tr('يكتبون الآن:', 'Replying:')} {busyReplies.map((r) => names[r.id]).join(' · ')}
              </small>
            ) : (
              <small>
                {speaking
                  ? `${names[speaking.id]} ${tr('يكتب الآن…', 'is typing…')}`
                  : tr('جارٍ تجهيز الرد التالي…', 'Preparing next reply…')}
                {queued.length > 0 && (
                  <span className="queued-list">
                    {' · '}
                    {tr('التالي:', 'Next:')} {queued.map((id) => names[id]).join(' · ')}
                  </span>
                )}
              </small>
            )}
          </div>
          <div className="live-actions">
            {!isSummarizing && busyReplies.length === 1 && speaking && (
              <button onClick={handleSkip}>{tr('تخطّي', 'Skip')}</button>
            )}
            <button onClick={handleStop}>{tr('إيقاف البقية', 'Stop all')}</button>
          </div>
        </div>
      )}

      <div className="compose group-composer">
        {workspace && (
          <WorkspaceBar
            workspace={workspace}
            busy={busy}
            onModeChange={onWorkspaceModeChange}
            onClear={onClearWorkspace}
          />
        )}
        {images.length > 0 && (
          <div className="image-strip" role="region" aria-label={tr('الصور المرفقة', 'Staged images')}>
            {images.map((img) => (
              <div key={img.id} className="image-thumb" title={img.name}>
                <img src={img.preview} alt={img.name} />
                <div className="image-thumb-info">
                  <span className="image-thumb-name" dir="ltr">
                    {img.name}
                  </span>
                  <small dir="ltr">{formatKb(img.bytes)} KB</small>
                </div>
                <button
                  type="button"
                  className="image-thumb-remove"
                  disabled={busy}
                  aria-label={tr(`إزالة ${img.name}`, `Remove ${img.name}`)}
                  onClick={() => onRemoveImage(img.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {snap && (
          <div className="attach-bar" role="region" aria-label={tr('الملفات المرفقة', 'Attached files')}>
            <div className="attach-info" title={snap.files.map((f) => f.path).join(' · ')}>
              <span className="attach-files">
                {snap.files
                  .slice(0, MAX_PREVIEW_FILES)
                  .map((f) => shortFileName(f.path))
                  .join(' · ')}
                {snap.files.length > MAX_PREVIEW_FILES && ` +${snap.files.length - MAX_PREVIEW_FILES}`}
              </span>
              <small className="attach-meta" dir="ltr">
                {snapKb} KB · ~{snapTokens}k {tr('توكن', 'tokens')}
              </small>
              {snapWarn && (
                <span className="attach-warn">
                  {tr('حجم كبير — يستهلك حصة أكبر', 'Large attachment — uses more quota')}
                </span>
              )}
            </div>
            <button
              type="button"
              className="copy attach-clear"
              disabled={busy}
              aria-label={tr('إزالة المرفقات', 'Detach files')}
              onClick={onClearSnapshot}
            >
              ×
            </button>
          </div>
        )}
        {quote && (
          <div className="quote-preview">
            <div className="quote-preview-body">
              <small className="quote-author">
                {tr('رداً على', 'Replying to')} {authorLabel(quote.author)}
              </small>
              <span className="quote-excerpt" dir={textDir(quote.excerpt)}>
                {quote.excerpt}
              </span>
            </div>
            <button
              className="copy quote-cancel"
              aria-label={tr('إلغاء الرد', 'Cancel reply')}
              onClick={() => onQuoteChange(undefined)}
            >
              ×
            </button>
          </div>
        )}

        <div className="mention-bar" role="group" aria-label={tr('إشارة سريعة', 'Quick mentions')}>
          <div className="mention-chips">
            {config.active.map((id) => {
              const active = hasMention(draft, id)
              return (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  className={active ? `mention-chip active chip-${id}` : `mention-chip chip-${id}`}
                  aria-pressed={active}
                  onClick={() => handleMentionClick(id)}
                >
                  {`@${names[id]}`}
                </button>
              )
            })}
          </div>
          <small className="mention-hint">
            {tr('Enter للإرسال · Shift+Enter لسطر جديد', 'Enter to send · Shift+Enter for newline')}
          </small>
        </div>

        <textarea
          ref={textareaRef}
          dir={textDir(draft)}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder={
            chat.turns.length > 0
              ? tr('اكتب رسالتك للقروب أو استخدم @codex…', 'Message the group or use @codex…')
              : tr('اطرح موضوع النقاش للقروب…', 'Start a topic with the group…')
          }
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              onSend()
            }
          }}
        />

        <div className="actions">
          <button
            disabled={busy}
            className={snap ? 'active attachment' : 'attachment'}
            title={snap?.files.map((f) => f.path).join(' · ')}
            onClick={onOpenFiles}
          >
            {snap
              ? (snap.root.split(/[\\/]/).at(-1) || tr('ملفات', 'Files')) +
                ' · ' +
                snap.files.length +
                ' ' +
                tr('ملفات', 'files')
              : tr('＋ ملفات المشروع', '＋ Project files')}
          </button>

          <button type="button" disabled={busy || attaching} onClick={() => void handlePickLoose()}>
            {attaching ? tr('جارٍ الإرفاق…', 'Attaching…') : tr('📎 ملفات', '📎 Attach files')}
          </button>

          <button
            type="button"
            disabled={busy || attaching || images.length >= MAX_IMAGES_PER_MESSAGE}
            title={tr(
              `إرفاق صور (أو لصق ⌘V) — الحد الأقصى ${MAX_IMAGES_PER_MESSAGE}`,
              `Attach images (or paste ⌘V) — max ${MAX_IMAGES_PER_MESSAGE}`,
            )}
            onClick={() => void handlePickImages()}
          >
            {tr('🖼 صور', '🖼 Images')}
            {images.length > 0 && ` (${images.length})`}
          </button>

          <button disabled={busy} onClick={onOpenSettings}>
            {config.active.map((id) => names[id]).join(' · ')}　⌄
          </button>

          {showCharCount && (
            <small className="char-count">
              {draft.length} / {MAX_MESSAGE_CHARS}
            </small>
          )}

          <button
            className="primary"
            disabled={!draft.trim() || busy || !config.active.length}
            onClick={onSend}
          >
            {tr('إرسال　↑', 'Send ↑')}
          </button>
        </div>
      </div>
    </section>
  )
}
