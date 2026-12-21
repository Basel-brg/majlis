import { CouncilSetup, getModes } from './CouncilSetup'
import { textDir } from '../direction.ts'
import { AgreementMap } from './AgreementMap'
import { GroupChat, WorkspaceBar } from './GroupChat'
import { Templates, getTemplates } from './Templates'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type {
  Bridge,
  Chat,
  ChatKind,
  Config,
  Entry,
  GroupMode,
  GroupOrder,
  GroupRoles,
  GroupSkill,
  Id,
  ImageAttachment,
  PinnedMessage,
  Quote,
  Reply,
  Snapshot,
  WorkspaceConfig,
} from '../types'
import './style.css'
import ProjectPanel, { errorText, type Selection } from './ProjectPanel'
import type { Review } from '../types'
declare global {
  interface Window {
    majlis: Bridge
  }
}
const api = window.majlis
type Init = Awaited<ReturnType<Bridge['init']>>
const names = { codex: 'Codex', claude: 'Claude', agy: 'Gemini' }
import { Brand, Logo, StyledText, tr, applyPrefs, Copy } from './ui'
import { Extras, type Overlay } from './Extras'
import type { Match, Preferences } from '../types'
import { MAX_IMAGES_PER_MESSAGE, MAX_MESSAGE_CHARS, MAX_TITLE_CHARS } from '../limits.ts'
type HistoryFilter = 'all' | 'council' | 'group'
const blank = (kind: ChatKind = 'council'): Chat => ({ id: '', title: '', kind, turns: [] })
const brand = (id: Id) => <Brand id={id} />
const modelName = (m: string) =>
  m === 'auto' ? tr('تلقائي', 'Automatic') : m.replace('gemini-4-', 'Gemini 4 ')
const step = (n: number) => (n ? tr('جولة ', 'Round ') + n : tr('طاولة المجلس', 'Council'))
const ready = (r: Reply) => !r.busy && !r.error && !!r.answer
const defaultPrefs: Preferences = { language: 'ar', theme: 'dark', timeout: 300, autoTest: false }
function App() {
  const [modal, display] = useState<Overlay>(),
    [prefs, pref] = useState<Preferences>(defaultPrefs)
  const [refreshKey, reload] = useState(0)
  const [hits, hit] = useState<Match[]>([])
  const [selectedText, selectText] = useState<{ id: Id; text: string }>()

  const refresh = (p: Preferences) => {
    applyPrefs(p)
    pref(p)
    init()
  }

  const [selection, save] = useState<Selection>(),
    [looseSnap, setLooseSnap] = useState<Snapshot>(),
    [workspace, setWorkspace] = useState<WorkspaceConfig | undefined>(undefined),
    [images, setImages] = useState<ImageAttachment[]>([]),
    [panel, open] = useState<'files' | 'plan' | 'diff'>(),
    [reviews, update] = useState<Review[]>([])
  const snap = looseSnap ?? selection?.snapshot
  const attachment = snap
    ? { key: snap.key, paths: snap.files.map((f) => f.path), digest: snap.digest }
    : undefined
  const [info, setInfo] = useState<Init>(),
    [config, setConfig] = useState<Config>(),
    [list, setList] = useState<Entry[]>([])
  const [chat, setChat] = useState<Chat>(blank),
    [chatKind, setChatKind] = useState<ChatKind>('council'),
    [groupOrder, setGroupOrder] = useState<GroupOrder>('rotate'),
    [groupMode, setGroupMode] = useState<GroupMode>('sequential'),
    [groupRoles, setGroupRoles] = useState<GroupRoles>({}),
    [groupSkill, setGroupSkill] = useState<GroupSkill | undefined>(undefined),
    [quote, setQuote] = useState<Quote | undefined>(undefined),
    [groupFocusKey, setGroupFocusKey] = useState(''),
    [busy, setBusy] = useState(false),
    [settings, setup] = useState(true)
  const [index, choose] = useState(0),
    [tab, view] = useState(0),
    [src, focus] = useState(''),
    [search, filter] = useState(''),
    [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all'),
    [renamingId, setRenamingId] = useState(''),
    [renameDraft, setRenameDraft] = useState(''),
    [renamingBusy, setRenamingBusy] = useState(false)
  const [draft, edit] = useState(''),
    [now, tick] = useState(Date.now()),
    [err, error] = useState(''),
    [loading, check] = useState(true)
  function show(c: Chat) {
    if (chat.temporary && chat.id && c.id !== chat.id) void api.privacy({ op: 'forget' })
    if (!c.id && info?.config.active.length) setConfig(info.config)
    selectText(undefined)
    const last = c.turns.at(-1)?.config
    if (
      last &&
      info &&
      last.active.every((id) => info.tools.some((t) => t.id === id && t.version)) &&
      info.tools.every(({ id }) => info.models[id][last.choices[id].model]?.includes(last.choices[id].effort))
    )
      setConfig(last)
    save(undefined)
    setLooseSnap(undefined)
    setWorkspace(c.workspace)
    setImages([])
    update([])
    reload((v) => v + 1)
    setChat(c)
    setChatKind(c.kind === 'group' ? 'group' : 'council')
    setGroupOrder(c.groupOrder ?? 'rotate')
    setGroupMode(c.groupMode ?? 'sequential')
    setGroupRoles(c.groupRoles ?? {})
    setGroupSkill(c.skill)
    setQuote(undefined)
    setGroupFocusKey('')
    choose(Math.max(0, c.turns.length - 1))
    focus('')
    view(0)
    edit('')
    setup(false)
  }
  async function init() {
    check(true)
    try {
      const data = await api.init()
      setInfo(data)
      setList(data.list)
      const available = data.tools.filter((t) => t.version).map((t) => t.id)
      const c = data.config
      c.active = c.active.filter((id) => available.includes(id))
      if (!c.active.length) c.active = available
      if (!c.active.includes(c.judge)) c.judge = c.active[0] || 'codex'
      if (c.active.length < 2 && c.mode === 'debate') c.mode = 'parallel'
      setConfig(c)
      if (data.current) {
        show(data.current.chat)
        setBusy(true)
      }
    } catch {
      error(tr('تعذّر فتح قاعدة البيانات أو فحص الأدوات', 'Could not open the database or detect the tools'))
    } finally {
      check(false)
    }
  }
  useEffect(() => {
    const unsubscribe = api.listen(({ chat: c, running }) => {
      const t = c.turns.at(-1)
      if (!t) return
      setChat(c)
      setChatKind(c.kind === 'group' ? 'group' : 'council')
      if (c.groupOrder) setGroupOrder(c.groupOrder)
      if (c.groupMode) setGroupMode(c.groupMode)
      if (c.groupRoles) setGroupRoles(c.groupRoles)
      setWorkspace(c.workspace)
      if (c.skill) setGroupSkill(c.skill)
      choose(c.turns.length - 1)
      setBusy(running)
      if (c.kind !== 'group') view(t.judge ? -1 : Math.max(0, t.stages.length - 1))
      if (!running)
        api
          .list()
          .then(setList)
          .catch((e) => error(errorText(e)))
    })
    api
      .preferences()
      .catch(() => {
        // Saved settings unreadable: start with defaults instead of hanging on the splash screen.
        error(
          tr(
            'تعذّر قراءة الإعدادات، تم استخدام الإعدادات الافتراضية',
            'Could not read settings; using defaults',
          ),
        )
        return defaultPrefs
      })
      .then((p) => {
        applyPrefs(p)
        pref(p)
        if (!localStorage.getItem('onboarded')) display({ page: 'welcome' })
        init()
      })
    return unsubscribe
  }, [])
  useEffect(() => {
    const q = matchMedia('(prefers-color-scheme: dark)')
    const update = () => applyPrefs(prefs)
    q.addEventListener('change', update)
    return () => q.removeEventListener('change', update)
  }, [prefs])
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      if (search.trim())
        api
          .search(search.trim())
          .then((rows) => {
            if (live) hit(rows)
          })
          .catch(() => {
            if (live) hit([])
          })
    }, 180)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [search, modal, list])
  useEffect(() => {
    selectText(undefined)
  }, [tab, index])

  useEffect(() => {
    let live = true
    if (chat.id)
      api
        .reviews(chat.id)
        .then((rs) => {
          if (live) update(rs)
        })
        .catch((e) => {
          if (live) error(errorText(e))
        })
    return () => {
      live = false
    }
  }, [chat.id, refreshKey])
  useEffect(() => {
    if (busy) {
      const h = setInterval(() => tick(Date.now()), 500)
      return () => clearInterval(h)
    }
  }, [busy])
  if (!info || !config) return <div className="intro">{err || tr('جارٍ فحص الأدوات…', 'Checking tools…')}</div>
  const c = config,
    t = chat.turns[index],
    latest = index === chat.turns.length - 1
  async function command(fn: () => Promise<void>) {
    if (busy) return
    error('')
    focus('')
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      error(errorText(e))
      setBusy(false)
    }
  }
  const isGroup = chat.kind === 'group' || (!chat.id && !chat.turns.length && chatKind === 'group')
  const switchNewKind = (kind: ChatKind) => {
    setChatKind(kind)
    setChat((prev) => ({ ...prev, kind }))
    setQuote(undefined)
    if (kind === 'council') setGroupSkill(undefined)
  }
  const newChatSwitcher = (
    <div className="kind-switch" role="tablist" aria-label={tr('نوع المحادثة', 'Conversation type')}>
      <button
        role="tab"
        aria-selected={!isGroup}
        className={!isGroup ? 'active' : ''}
        onClick={() => switchNewKind('council')}
      >
        {tr('مجلس', 'Council')}
      </button>
      <button
        role="tab"
        aria-selected={isGroup}
        className={isGroup ? 'active' : ''}
        onClick={() => switchNewKind('group')}
      >
        {tr('قروب', 'Group')}
      </button>
    </div>
  )
  function send() {
    if (!draft.trim() || busy || !config?.active.length) return
    const imageIds = images.length > 0 ? images.map((i) => i.id) : undefined
    const workspacePayload = workspace ? { key: workspace.key ?? chat.id, mode: workspace.mode } : undefined
    const clearWorkspace = Boolean(chat.id && chat.workspace && !workspace)
    command(async () => {
      if (isGroup) {
        await api.send(chat.id, draft, c, attachment, chat.temporary, {
          kind: 'group',
          groupOrder,
          groupMode,
          groupRoles,
          workspace: workspacePayload,
          clearWorkspace,
          skill: groupSkill,
          clearSkill: Boolean(chat.id && chat.skill && !groupSkill),
          quote,
          imageIds,
        })
        setQuote(undefined)
        setImages([])
      } else {
        await api.send(chat.id, draft, c, attachment, chat.temporary, {
          workspace: workspacePayload,
          clearWorkspace,
        })
      }
      edit('')
    })
  }
  const deleteChat = async () => {
    try {
      if (await api.privacy({ op: 'chat', id: chat.id })) {
        show(blank(isGroup ? 'group' : 'council'))
        setList(await api.list())
      }
    } catch (e) {
      error(errorText(e))
    }
  }
  const action = (op: 'summary' | 'retry' | 'debate', id?: Id) =>
    command(() => api.action(op, chat.id, id, attachment))
  const last = (t?.stages.length ?? 0) - 1
  const rs = t?.stages[tab] ?? []
  const userConfig = t?.config ?? c
  const participants = t ? (t.stages[tab]?.map((r) => r.id) ?? []) : c.active
  const openSettings = () => {
    error('')
    setup(true)
  }
  const jump = async (id: string, n: number, stage = 0, source?: Id) => {
    try {
      const target = await api.load(id)
      show(target)
      choose(n)
      view(stage)
      if (target.kind === 'group') {
        setGroupFocusKey(source ? `${n}:${stage}:${source}` : `${n}:user`)
      } else if (source) {
        focus(stage + ':' + source)
      }
      error('')
    } catch (e) {
      error(errorText(e))
    }
  }
  const exportChat = async () => {
    try {
      await api.exportFile(chat.id)
    } catch (e) {
      error(errorText(e))
    }
  }
  const exportSpec = async (): Promise<boolean> => {
    if (!chat.id) return false
    try {
      return await api.exportSpec(chat.id)
    } catch (e) {
      error(errorText(e))
      return false
    }
  }
  const togglePin = async (item: PinnedMessage) => {
    if (!chat.id) return
    try {
      const pins = await api.pin(chat.id, item)
      setChat((prev) => (prev.id === chat.id ? { ...prev, pins } : prev))
    } catch (e) {
      error(errorText(e))
    }
  }
  const clearSnapshot = () => {
    setLooseSnap(undefined)
    save((prev) => (prev ? { project: prev.project } : undefined))
  }
  const handleAddImages = (next: ImageAttachment[]) => {
    if (!next.length) return
    setImages((prev) => {
      const seen = new Set(prev.map((i) => i.id))
      const merged = [...prev]
      for (const img of next) {
        if (!seen.has(img.id) && merged.length < MAX_IMAGES_PER_MESSAGE) {
          seen.add(img.id)
          merged.push(img)
        }
      }
      return merged
    })
  }
  const handleRemoveImage = (id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id))
  }
  const handleResetSessions = async () => {
    if (!chat.id || busy) return
    try {
      const updated = await api.resetSessions(chat.id)
      setChat(updated)
    } catch (e) {
      error(errorText(e))
    }
  }
  const handleTogglePinChat = async (id: string) => {
    if (busy) return
    try {
      const pinned = await api.togglePinChat(id)
      setList(await api.list())
      setChat((prev) => (prev.id === id ? { ...prev, pinned } : prev))
    } catch (e) {
      error(errorText(e))
    }
  }
  const startRename = (entry: Entry) => {
    setRenamingId(entry.id)
    setRenameDraft(entry.title)
  }
  const cancelRename = () => {
    if (renamingBusy) return
    setRenamingId('')
    setRenameDraft('')
  }
  const commitRename = async (id: string) => {
    const trimmed = renameDraft.trim().slice(0, MAX_TITLE_CHARS)
    if (!trimmed) {
      cancelRename()
      return
    }
    setRenamingBusy(true)
    try {
      await api.renameChat(id, trimmed)
      setList(await api.list())
      setChat((prev) => (prev.id === id ? { ...prev, title: trimmed } : prev))
      setRenamingId('')
      setRenameDraft('')
    } catch (e) {
      error(errorText(e))
    } finally {
      setRenamingBusy(false)
    }
  }
  const filteredList = list.filter((entry) => {
    if (historyFilter === 'council') return entry.kind !== 'group'
    if (historyFilter === 'group') return entry.kind === 'group'
    return true
  })
  return (
    <>
      {modal && (
        <Extras
          key={modal.page}
          dialog={modal}
          chat={chat}
          index={index}
          tools={info.tools}
          config={c}
          settings={prefs}
          refresh={refresh}
          resetHistory={() => {
            show(blank())
            filter('')
            init()
          }}
          close={() => {
            if (modal.page === 'welcome') localStorage.setItem('onboarded', '1')
            display(undefined)
          }}
          open={display}
          go={(d) => {
            display(undefined)
            jump(d.chat, d.turn)
          }}
          share={async (q, chosen) => {
            focus('')
            await api.send(
              chat.id,
              q,
              chosen,
              undefined,
              chat.temporary,
              isGroup ? { kind: 'group', groupOrder, groupMode, groupRoles, skill: groupSkill } : undefined,
            )
            display(undefined)
          }}
        />
      )}
      {panel && (
        <ProjectPanel
          autoTest={prefs.autoTest}
          api={api}
          page={panel}
          close={() => open(undefined)}
          chat={chat.id}
          config={config}
          turn={t}
          models={info.models}
          tools={info.tools}
          selection={selection}
          save={(v) => {
            setLooseSnap(undefined)
            save(v)
          }}
          activeWorkspace={workspace}
          onLinkWorkspace={(project) => {
            setWorkspace({
              key: project.key,
              root: project.root,
              name: project.root.split('/').pop() || project.root,
              mode: 'readonly',
            })
            open(undefined)
          }}
          reviews={reviews}
          update={(r) => update((prev) => [r, ...prev.filter((x) => x.key !== r.key)])}
        />
      )}
      <header />
      <aside>
        <h2>
          <Logo /> {tr('مجلس الموديلات', 'Majlis')}
        </h2>
        <div className="new-chat-row">
          <button disabled={busy || !c.active.length} onClick={() => show(blank('council'))}>
            {tr('＋ مجلس', '＋ Council')}
          </button>
          <button disabled={busy || !c.active.length} onClick={() => show(blank('group'))}>
            {tr('＋ قروب', '＋ Group')}
          </button>
        </div>
        <input
          className="search"
          type="search"
          maxLength={300}
          placeholder={tr('بحث في المحادثات…', 'Search conversations…')}
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        <div
          className="history-filter"
          role="tablist"
          aria-label={tr('تصفية المحادثات', 'Filter conversations')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={historyFilter === 'all'}
            className={historyFilter === 'all' ? 'active' : ''}
            onClick={() => setHistoryFilter('all')}
          >
            {tr('الكل', 'All')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={historyFilter === 'council'}
            className={historyFilter === 'council' ? 'active' : ''}
            onClick={() => setHistoryFilter('council')}
          >
            {tr('مجالس', 'Councils')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={historyFilter === 'group'}
            className={historyFilter === 'group' ? 'active' : ''}
            onClick={() => setHistoryFilter('group')}
          >
            {tr('قروبات', 'Groups')}
          </button>
        </div>
        <div className="history">
          {search.trim() ? (
            hits.length ? (
              hits.map((m) => (
                <button
                  disabled={busy}
                  key={[m.id, m.turn, m.stage, m.source, m.private, m.decision].join(':')}
                  onClick={async () => {
                    await jump(m.id, m.turn, m.stage, m.source)
                    if (m.private && m.source)
                      display({
                        page: 'side',
                        loc: { chat: m.id, turn: m.turn, stage: m.stage, id: m.source },
                      })
                    if (m.decision) display({ page: 'register', key: m.decision })
                  }}
                >
                  {m.private ? '◈ ' : m.decision ? '◇ ' : ''}
                  {m.title}
                  <small>{m.snippet}</small>
                </button>
              ))
            ) : (
              <small>{tr('لا توجد نتائج', 'No results')}</small>
            )
          ) : filteredList.length === 0 ? (
            <small className="history-empty">{tr('لا توجد محادثات هنا', 'No conversations here')}</small>
          ) : (
            filteredList.map((s) => {
              const isRenaming = renamingId === s.id
              return (
                <div
                  key={s.id}
                  className={`history-row${s.id === chat.id ? ' active' : ''}${s.pinned ? ' is-pinned' : ''}`}
                >
                  {isRenaming ? (
                    <input
                      className="rename-input"
                      type="text"
                      autoFocus
                      maxLength={MAX_TITLE_CHARS}
                      dir={textDir(renameDraft)}
                      aria-label={tr('تعديل عنوان المحادثة', 'Rename conversation')}
                      value={renameDraft}
                      disabled={renamingBusy}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          void commitRename(s.id)
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelRename()
                        }
                      }}
                      onBlur={cancelRename}
                    />
                  ) : (
                    <>
                      <button
                        className="history-item"
                        disabled={busy}
                        title={s.title}
                        onClick={async () => {
                          try {
                            show(await api.load(s.id))
                            error('')
                          } catch (e) {
                            error(errorText(e))
                          }
                        }}
                      >
                        <span className="history-title">
                          {s.pinned && (
                            <span
                              className="history-pin-indicator"
                              title={tr('مثبتة', 'Pinned')}
                              aria-label={tr('مثبتة', 'Pinned')}
                            >
                              📌
                            </span>
                          )}
                          {s.kind === 'group' && (
                            <span className="kind-badge" title={tr('محادثة قروب', 'Group chat')}>
                              {tr('قروب', 'Group')}
                            </span>
                          )}
                          <span className="history-text">{s.title}</span>
                        </span>
                        <small>
                          {new Date(s.updated).toLocaleString(prefs.language, {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </small>
                      </button>
                      <div className="history-actions">
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={Boolean(s.pinned)}
                          title={
                            s.pinned ? tr('إلغاء التثبيت', 'Unpin chat') : tr('تثبيت المحادثة', 'Pin chat')
                          }
                          aria-label={
                            s.pinned ? tr('إلغاء التثبيت', 'Unpin chat') : tr('تثبيت المحادثة', 'Pin chat')
                          }
                          onClick={() => void handleTogglePinChat(s.id)}
                        >
                          📌
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          title={tr('إعادة تسمية', 'Rename chat')}
                          aria-label={tr('إعادة تسمية', 'Rename chat')}
                          onClick={() => startRename(s)}
                        >
                          ✎
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>
        {reviews.length > 0 && (
          <button className="reviews" disabled={busy} onClick={() => open('diff')}>
            {tr('مراجعة التغييرات ·', 'Review changes ·')} {reviews.length}
          </button>
        )}
        <button disabled={busy} onClick={() => display({ page: 'register' })}>
          {tr('◇　سجل القرارات', '◇ Decision log')}
        </button>
        <button disabled={busy} onClick={() => display({ page: 'guide' })}>
          {tr('؟　كيف يتم التواصل؟', '? How it works')}
        </button>
        <button disabled={busy} onClick={() => display({ page: 'prefs' })}>
          {tr('⚙　إعدادات التطبيق', '⚙ Settings')}
        </button>
        <button onClick={openSettings} disabled={busy}>
          {tr('◎　إعداد المجلس', '◎ Council setup')}
        </button>
      </aside>
      <main>
        {err && <p className="err">{err}</p>}
        {settings ? (
          <CouncilSetup
            info={info}
            c={c}
            setConfig={setConfig}
            loading={loading}
            init={init}
            confirm={async () => {
              await api.configure(c)
              setInfo({ ...info, config: c })
              setup(false)
            }}
            error={error}
          />
        ) : isGroup ? (
          <GroupChat
            api={api}
            chat={chat}
            config={c}
            groupOrder={groupOrder}
            onGroupOrderChange={setGroupOrder}
            groupMode={groupMode}
            onGroupModeChange={setGroupMode}
            groupRoles={groupRoles}
            onGroupRolesChange={setGroupRoles}
            skill={groupSkill}
            onSkillChange={setGroupSkill}
            quote={quote}
            onQuoteChange={setQuote}
            draft={draft}
            onDraftChange={edit}
            busy={busy}
            now={now}
            snap={snap}
            images={images}
            onAddImages={handleAddImages}
            onRemoveImage={handleRemoveImage}
            onResetSessions={() => void handleResetSessions()}
            focusKey={groupFocusKey}
            newChatSwitcher={newChatSwitcher}
            onOpenFiles={() => open('files')}
            onOpenSettings={openSettings}
            onOpenPlan={() => open('plan')}
            onOpenSaveDecision={() => display({ page: 'save' })}
            onDeleteChat={() => void deleteChat()}
            onExportChat={() => void exportChat()}
            onExportSpec={exportSpec}
            onToggleTemporary={(temporary) => setChat({ ...chat, temporary })}
            onSend={send}
            onDiscuss={() => action('debate')}
            onSummarize={() => action('summary')}
            onRetry={(id) => action('retry', id)}
            onPin={(item) => void togglePin(item)}
            onAttachSnapshot={(next) => setLooseSnap(next)}
            onClearSnapshot={clearSnapshot}
            workspace={workspace}
            onWorkspaceModeChange={(mode) => setWorkspace((prev) => (prev ? { ...prev, mode } : prev))}
            onClearWorkspace={() => setWorkspace(undefined)}
            onError={error}
          />
        ) : (
          <>
            <div className="top">
              <nav>
                {(t?.stages ?? [[]]).map((_, i) => (
                  <button
                    key={step(i)}
                    disabled={busy && i !== tab}
                    className={tab === i ? 'active' : ''}
                    onClick={() => {
                      view(i)
                      focus('')
                    }}
                  >
                    {step(i)}
                  </button>
                ))}
                {t?.judge && (
                  <button
                    disabled={busy && tab !== -1}
                    className={tab === -1 ? 'active' : ''}
                    onClick={() => view(-1)}
                  >
                    {tr('خريطة الاتفاق والخلاف', 'Agreement map')}
                  </button>
                )}
              </nav>
              {t && (
                <select
                  className="turns"
                  aria-label={tr('رسائل المحادثة', 'Conversation turns')}
                  value={index}
                  disabled={busy}
                  onChange={(e) => {
                    choose(+e.target.value)
                    view(0)
                    focus('')
                  }}
                >
                  {chat.turns.map((x, i) => (
                    <option key={chat.id + ':' + i} value={i}>
                      {i + 1} / {chat.turns.length}　{x.question.slice(0, 32)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {t && (
              <div className="utility">
                {!chat.temporary && (
                  <button disabled={busy} onClick={() => display({ page: 'save' })}>
                    {tr('◇ حفظ القرار', '◇ Save decision')}
                  </button>
                )}
                {!chat.temporary && (
                  <button disabled={busy} onClick={() => void deleteChat()}>
                    {tr('حذف', 'Delete')}
                  </button>
                )}
                <button disabled={busy} onClick={exportChat}>
                  {tr('↗ تصدير المحادثة', '↗ Export conversation')}
                </button>
              </div>
            )}
            {!t && (
              <div className="new-chat-bar">
                {newChatSwitcher}
                <label className="temporary">
                  <input
                    type="checkbox"
                    checked={!!chat.temporary}
                    onChange={(e) => setChat({ ...chat, temporary: e.target.checked })}
                  />
                  {tr(' مجلس مؤقت', ' Temporary council')}
                </label>
              </div>
            )}
            {chat.temporary && (
              <small>
                {tr(
                  'مؤقت · يختفي عند مغادرته. المزوّدون قد يحتفظون بالطلبات. الحفظ والتنفيذ والمتابعة الخاصة غير متاحة.',
                  'Temporary · cleared on leaving. Providers may retain requests. Saving, execution and private threads are disabled.',
                )}
              </small>
            )}
            <h1 className="question" dir={textDir(t?.question ?? '')}>
              {t?.question || tr('وش حاب تناقش اليوم؟', 'What would you like to discuss?')}
            </h1>
            {t?.attachment && (
              <small className="attached" title={t.attachment.paths.join(' · ')}>
                {tr('ملفات الرسالة ·', 'Attachments ·')} {t.attachment.name}
                {' / '}
                {t.attachment.paths.join(' · ')}
              </small>
            )}
            {!t && <Templates choose={(text) => edit(text + '\n' + draft)} />}
            {t?.notice && <small>{t.notice}</small>}
            {tab === -1 && t?.judge ? (
              <AgreementMap key={index} t={t} view={view} focus={focus} />
            ) : (
              <div className="columns">
                {participants.map((id) => {
                  const r = rs.find((x) => x.id === id),
                    choice = userConfig.choices[id]
                  return (
                    <article key={id} className={src === tab + ':' + id ? 'source' : ''}>
                      {brand(id)}
                      <small dir="ltr">
                        {modelName(choice.model)} · {modelName(choice.effort)}
                      </small>
                      <div
                        className="answer"
                        dir={textDir(r?.answer ?? '')}
                        onMouseUp={(e) => {
                          const sel = window.getSelection()
                          if (
                            sel &&
                            e.currentTarget.contains(sel.anchorNode) &&
                            e.currentTarget.contains(sel.focusNode)
                          )
                            selectText({ id, text: sel.toString() })
                        }}
                        key={index + ':' + tab + ':' + chat.id}
                      >
                        {r?.answer ? (
                          <StyledText text={r.answer} />
                        ) : !r ? (
                          tr('بانتظار سؤالك', 'Waiting for your question')
                        ) : r.busy ? (
                          tr('جارٍ انتظار الرد…', 'Waiting for a response…')
                        ) : (
                          ''
                        )}
                        {r?.busy && <i> ▍</i>}
                      </div>
                      {r && ready(r) && !busy && (
                        <div className="replyTools">
                          <button
                            disabled={chat.temporary}
                            onClick={() =>
                              display({ page: 'side', loc: { chat: chat.id, turn: index, stage: tab, id } })
                            }
                          >
                            {tr('متابعة', 'Follow up')}
                          </button>
                          <button
                            onClick={() =>
                              display({
                                page: 'share',
                                loc: { chat: chat.id, turn: index, stage: tab, id },
                                quote:
                                  selectedText?.id === id && selectedText.text ? selectedText.text : r.answer,
                              })
                            }
                          >
                            {tr('مشاركة', 'Share')}
                          </button>
                          <Copy text={r.answer} />
                        </div>
                      )}
                      {r?.error && <p className="err">{r.error}</p>}
                      {r && (
                        <footer>
                          <small>
                            {Math.max(0, (r.elapsed ?? now - r.start) / 1000).toFixed(1)} {tr('ث', 's')}{' '}
                            {r.tokens ? ' · ' + r.tokens + tr(' توكن', ' tokens') : ''}
                          </small>
                          {r.busy ? (
                            <button onClick={() => api.stop(id)}>{tr('إيقاف', 'Stop')}</button>
                          ) : latest && last === tab && !busy && (!t?.judge || r.error) ? (
                            <button onClick={() => action('retry', id)}>{tr('إعادة', 'Retry')}</button>
                          ) : null}
                        </footer>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
            {busy ? (
              <div className="actions">
                <small>{tr('المجلس يعمل…', 'Working…')}</small>
                <button onClick={() => api.stop()}>{tr('إيقاف المجلس', 'Stop council')}</button>
              </div>
            ) : t && latest ? (
              <div className="actions">
                {!chat.temporary && t.stages.flat().some(ready) && (
                  <button className="execute" onClick={() => open('plan')}>
                    {tr('اعتماد خطة التنفيذ', 'Review plan')}
                  </button>
                )}
                <div>
                  {last < 2 && (t.stages[last]?.filter(ready).length ?? 0) >= 2 && (
                    <button onClick={() => action('debate')}>{tr('＋ جولة نقاش', '＋ Debate round')}</button>
                  )}
                  {t.stages.flat().some(ready) && (
                    <button onClick={() => action('summary')}>
                      {t.judge
                        ? tr('إعادة التلخيص', 'Summarize again')
                        : tr('تلخيص ومقارنة', 'Compare answers')}
                    </button>
                  )}
                </div>
              </div>
            ) : null}
            <div className="compose">
              {workspace && (
                <WorkspaceBar
                  workspace={workspace}
                  busy={busy}
                  onModeChange={(mode) => setWorkspace((prev) => (prev ? { ...prev, mode } : prev))}
                  onClear={() => setWorkspace(undefined)}
                />
              )}
              <textarea
                dir={textDir(draft)}
                maxLength={MAX_MESSAGE_CHARS}
                placeholder={
                  t
                    ? tr('تابع المحادثة من آخر رسالة…', 'Follow up from the latest turn…')
                    : tr('اسأل المجلس…', 'Ask the council…')
                }
                value={draft}
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.metaKey) send()
                }}
              />
              <div className="actions">
                <button
                  disabled={busy}
                  className={snap ? 'active attachment' : 'attachment'}
                  title={snap?.files.map((f) => f.path).join(' · ')}
                  onClick={() => open('files')}
                >
                  {snap
                    ? snap.root.split('/').at(-1) + ' · ' + snap.files.length + ' ' + tr('ملفات', 'files')
                    : tr('＋ ملفات المشروع', '＋ Project files')}
                </button>
                <button disabled={busy} onClick={openSettings}>
                  {c.active.map((id) => names[id]).join(' · ')}　⌄
                </button>
                <button disabled={busy} onClick={openSettings}>
                  {getModes()[c.mode]}　⌄
                </button>
                {t && (
                  <select
                    className="tpl"
                    aria-label={tr('القوالب', 'Templates')}
                    value=""
                    onChange={(e) => edit(e.target.value + '\n' + draft)}
                  >
                    <option disabled value="">
                      {tr('قوالب', 'Templates')}
                    </option>
                    {getTemplates().map(([title, text]) => (
                      <option key={title} value={text}>
                        {title}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className="primary"
                  disabled={!draft.trim() || busy || !c.active.length}
                  onClick={send}
                >
                  {tr('إرسال　↑', 'Send ↑')}
                </button>
              </div>
            </div>
            <small>
              {snap
                ? tr(
                    'تُرفق الملفات المحددة مع كل رسالة حتى تزيلها.',
                    'Selected files will be attached to every message until removed.',
                  )
                : tr(
                    'يُرسل السياق الأخير لكل مشارك، وتُشارك الآراء في النقاش والتلخيص.',
                    'Each provider gets recent context. Debate and summary share replies.',
                  )}
              　⌘ + Enter
            </small>
          </>
        )}
      </main>
    </>
  )
}
const mount = document.getElementById('root')
if (!mount) throw Error('Missing root')
createRoot(mount).render(<App />)
