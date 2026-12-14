import { useState, useEffect, useRef } from 'react'
import { textDir } from '../direction.ts'
import type { Connection, Preferences, Decision, Side, Location, Id, Config, Chat, Tool } from '../types'
import { Brand, Logo, names, tr, StyledText, Copy, pick, useEscape } from './ui'
import { errorText } from './ProjectPanel'
import { MAX_MESSAGE_CHARS, MAX_SHARE_CHARS, MAX_SIDE_CHARS } from '../limits.ts'
const api = window.majlis
const languages: readonly Preferences['language'][] = ['ar', 'en']
const themes: readonly Preferences['theme'][] = ['dark', 'light', 'system']
export type Page = 'prefs' | 'welcome' | 'guide' | 'register' | 'save' | 'side' | 'share'
export type Overlay = { page: Page; loc?: Location; quote?: string; key?: string }
type Props = {
  dialog: Overlay
  chat: Chat
  index: number
  tools: Tool[]
  config: Config
  close: () => void
  open: (o: Overlay) => void
  settings: Preferences
  resetHistory: () => void
  refresh: (p: Preferences) => void
  go: (d: Decision) => void
  share: (q: string, c: Config) => Promise<void>
}
export function Extras({
  dialog,
  chat,
  index,
  tools,
  config,
  close,
  open,
  settings,
  resetHistory,
  refresh,
  go,
  share,
}: Props) {
  const [custom, setCustom] = useState('')
  const [note, notify] = useState('')
  const { page, loc } = dialog
  const [connections, connectionsSet] = useState<Partial<Record<Id, Connection>>>({})
  const [pref, setPref] = useState(settings)
  const [lines, setLines] = useState<Side[]>([]),
    [cards, setCards] = useState<Decision[]>([])
  const [msg, write] = useState(''),
    [quote, edit] = useState(dialog.quote ?? ''),
    [search, find] = useState('')
  const [recipients, setIds] = useState(tools.filter((x) => x.version && x.id !== loc?.id).map((x) => x.id))
  const [busy, wait] = useState(false),
    [err, error] = useState(''),
    [loading, load] = useState(false)
  const t = chat.turns[index],
    original = loc ? chat.turns[loc.turn]?.stages[loc.stage]?.find((r) => r.id === loc.id) : undefined
  const [d, set] = useState<Decision>({
    key: '',
    chat: chat.id,
    turn: index,
    time: 0,
    project: t?.attachment?.name || '',
    title: t?.question.slice(0, 100) || '',
    reason: t?.report?.recommendation ?? '',
    objection: t?.report?.objection ?? '',
    revisit: '',
    links: true,
  })
  const titles = {
    prefs: tr('إعدادات التطبيق', 'Settings'),
    welcome: tr('أهلاً بك في مجلس الموديلات', 'Welcome to Majlis'),
    guide: tr('كيف يتم التواصل؟', 'How conversations work'),
    register: tr('سجل القرارات', 'Decision log'),
    save: tr('حفظ القرار', 'Save decision'),
    side: tr('متابعة فردية', 'Private follow-up'),
    share: tr('مشاركة مقتطف', 'Share an excerpt'),
  }
  async function doWork(fn: () => Promise<void>) {
    if (busy) return
    wait(true)
    error('')
    try {
      await fn()
    } catch (e) {
      error(errorText(e))
    } finally {
      wait(false)
    }
  }
  async function check(id: Id, action?: Parameters<typeof api.connection>[1]) {
    const result = await api.connection(id, action)
    connectionsSet((c) => ({ ...c, [id]: result }))
  }
  function probe() {
    load(true)
    Promise.all(tools.map((x) => check(x.id)))
      .catch((e) => error(errorText(e)))
      .finally(() => load(false))
  }
  useEffect(() => {
    if (page === 'welcome' || page === 'prefs') probe()
    if (page === 'side' && loc)
      api
        .side(loc)
        .then(setLines)
        .catch((e) => error(errorText(e)))
    if (page === 'register')
      api
        .decisions()
        .then((ds) =>
          setCards([...ds].sort((a, b) => Number(b.key === dialog.key) - Number(a.key === dialog.key))),
        )
        .catch((e) => error(errorText(e)))
  }, [])
  // Scroll to the newest reply only when replies change, not on every keystroke.
  const bottom = useRef<HTMLDivElement>(null)
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [lines, busy])
  useEscape(close, page !== 'welcome' && !busy)
  const ask = () =>
    doWork(async () => {
      if (loc && msg.trim()) {
        setLines(await api.side(loc, msg))
        write('')
      }
    })
  const shareTo = () =>
    doWork(async () => {
      const chosen = recipients[0]
      if (!chosen || !quote.trim()) return
      const question = (msg.trim() || tr('ما رأيك في هذا المقتطف؟', 'Review this excerpt.')) + '\n\n' + quote
      await share(question, { ...config, active: recipients, judge: chosen, mode: 'parallel' })
    })
  const guide = [
    [
      tr('المجلس', 'Council'),
      tr(
        'تصل رسالتك والملفات التي أكّدت اختيارها إلى المزوّدين المحددين عبر أدواتهم الرسمية. تبدأ الردود بشكل مستقل.',
        'Selected providers receive your question and confirmed files via their official CLIs. Initial answers are independent.',
      ),
    ],
    [
      tr('متابعة فردية', 'Private follow-up'),
      tr(
        'اختر متابعة من رد لفتح محادثة جانبية مع صاحبه. لا تدخل في الجولات أو الملخص. تُحفظ على هذا الجهاز.',
        'Follow up with one provider from an answer. This thread stays on your Mac and with that provider, outside debate and summary.',
      ),
    ],
    [
      tr('المشاركة', 'Sharing'),
      tr(
        'حدّد النص ثم اضغط مشاركة، أو حرّر المقتطف واختر المستلمين. يصبح النص المُرسل رسالة في المجلس.',
        'Select text or edit an excerpt. Choose recipients. The excerpt becomes a council message.',
      ),
    ],
    [
      tr('النقاش والقرار', 'Debate and decisions'),
      tr(
        'يقرأ المشاركون الآراء المكتملة في جولة أو جولتين. يربط الملخص المواقف بمصادرها. يمكنك حفظ قرار وتصديره.',
        'One or two review rounds share completed answers. Open linked positions in the map, save a decision and export it.',
      ),
    ],
    [
      tr('التنفيذ', 'Execution'),
      tr(
        'اختر ملفات مشروع Git موثوقًا وخطة ومنفذًا واحدًا. راجع الفرق ونتيجة الاختبار قبل القبول. لا يتم الدفع إلى GitHub.',
        'Choose files in a trusted Git repo, a plan and one executor. Review the diff and checks before applying. Nothing is pushed.',
      ),
    ],
  ]
  return (
    <div className="shade">
      <section role="dialog" aria-modal="true" className={'projectPanel extra ' + page}>
        <div className="top">
          <h2>
            <Logo />
            {titles[page]}
          </h2>
          {page !== 'welcome' && (
            <button disabled={busy} onClick={close}>
              {tr('إغلاق', 'Close')} ×
            </button>
          )}
        </div>
        {err && <p className="err">{err}</p>}
        {(page === 'prefs' || page === 'welcome') && (
          <>
            <small>
              {tr(
                'تسجيل الدخول يتم في الطرفية عبر الأداة الرسمية. لا تدخل مفاتيح أو رموزًا هنا.',
                'Sign in through each official CLI in Terminal. Never paste credentials here.',
              )}
            </small>
            <div className="scroll">
              <article className="connections">
                {tools.map(({ id }) => {
                  const x = connections[id]
                  return (
                    <div key={id} className="connection">
                      <div className="actions">
                        <Brand id={id} />
                        <small>{x?.version}</small>
                        <b className={x?.auth === 'yes' ? 'agree' : 'split'}>
                          {!x
                            ? tr('جارٍ الفحص…', 'Checking…')
                            : !x.version
                              ? tr('غير مثبت', 'Missing')
                              : x.auth === 'yes'
                                ? tr('✓ متصل', '✓ Signed in')
                                : x.auth === 'no'
                                  ? tr('يلزم الدخول', 'Sign in needed')
                                  : tr('غير مؤكد', 'Unverified')}
                        </b>
                        {x && (
                          <button
                            disabled={busy || loading}
                            onClick={() => doWork(() => check(id, x.version ? 'login' : 'install'))}
                          >
                            {!x.version
                              ? tr('دليل التثبيت', 'Install guide')
                              : tr('فتح تسجيل الدخول', 'Sign in')}
                          </button>
                        )}
                      </div>
                      <div className="actions">
                        <small className="path" dir="ltr">
                          {x?.bin || '—'}
                        </small>
                        <button disabled={busy || loading} onClick={() => doWork(() => check(id, 'pick'))}>
                          {tr('تحديد المسار', 'Choose CLI')}
                        </button>
                        {x?.custom && (
                          <button disabled={busy} onClick={() => doWork(() => check(id, 'reset'))}>
                            {tr('تلقائي', 'Auto')}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </article>
              {page === 'prefs' && (
                <details>
                  <summary>
                    {tr('تحديث الموديلات وإضافة إصدار Claude', 'Refresh models and add a Claude version')}
                  </summary>
                  <div className="actions">
                    <input
                      dir="ltr"
                      maxLength={108}
                      placeholder="claude-…"
                      aria-label="Claude model ID"
                      value={custom}
                      onChange={(e) => setCustom(e.target.value)}
                    />
                    <button
                      disabled={busy || !custom.trim()}
                      onClick={() =>
                        doWork(async () => {
                          await api.addClaude(custom)
                          setCustom('')
                          refresh(settings)
                          notify(tr('تمت الإضافة', 'Added'))
                        })
                      }
                    >
                      {tr('إضافة', 'Add')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        doWork(async () => {
                          await api.refreshModels()
                          refresh(settings)
                          notify(
                            tr('تم الفحص مع الاحتفاظ بالخيارات السابقة', 'Checked and kept existing options'),
                          )
                        })
                      }
                    >
                      {tr('تحديث Gemini', 'Refresh Gemini')}
                    </button>
                  </div>
                </details>
              )}
              <div className="prefsrow">
                <label>
                  {tr('لغة الواجهة', 'Language')}
                  <select
                    value={pref.language}
                    onChange={(e) => {
                      const language = pick(languages, e.target.value)
                      if (language) setPref({ ...pref, language })
                    }}
                  >
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label>
                  {tr('المظهر', 'Theme')}
                  <select
                    value={pref.theme}
                    onChange={(e) => {
                      const theme = pick(themes, e.target.value)
                      if (theme) setPref({ ...pref, theme })
                    }}
                  >
                    <option value="dark">{tr('داكن', 'Dark')}</option>
                    <option value="light">{tr('فاتح', 'Light')}</option>
                    <option value="system">{tr('حسب النظام', 'System')}</option>
                  </select>
                </label>
                <label>
                  {tr('المهلة بالثواني', 'Timeout in seconds')}
                  <select
                    value={pref.timeout}
                    onChange={(e) => setPref({ ...pref, timeout: +e.target.value })}
                  >
                    {[30, 60, 120, 300, 600, 900, 1800].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={pref.autoTest}
                  onChange={(e) => setPref({ ...pref, autoTest: e.target.checked })}
                />{' '}
                {tr(
                  'اختيار تشغيل الاختبارات المعزولة افتراضيًا في خطة التنفيذ',
                  'Preselect isolated checks when reviewing a plan',
                )}
              </label>
              <p className="hint">
                {tr(
                  'لتغيير الموديلات الافتراضية اختر إعداد المجلس ثم متابعة.',
                  'Set default models in Council setup, then choose Continue.',
                )}
              </p>
              {page === 'prefs' && (
                <details>
                  <summary>{tr('الخصوصية والنسخ الاحتياطي', 'Privacy and backups')}</summary>
                  <small>
                    {tr(
                      'النسخة الكاملة غير مشفرة وتشمل المتابعات الخاصة. الحذف لا يزيل النسخ الاحتياطية أو بيانات المزوّد. الاستيراد يستعيد المحادثات الناقصة ومتابعاتها وقراراتها فقط.',
                      'Full backups are unencrypted and include private replies. Deletion leaves backups and provider records intact. Import restores missing chats, follow-ups and decisions only.',
                    )}
                  </small>
                  <div className="actions">
                    {(['backup', 'restore', 'logs', 'clear'] as const).map((op) => (
                      <button
                        key={op}
                        disabled={busy}
                        onClick={() =>
                          doWork(async () => {
                            const result = await api.privacy({ op })
                            if (result === false) return
                            if (op === 'clear') {
                              resetHistory()
                              close()
                              return
                            }
                            if (op === 'restore') refresh(settings)
                            notify(
                              op === 'restore'
                                ? tr('عدد المحادثات المستوردة ', 'Imported chats ') + result
                                : tr('تم', 'Done'),
                            )
                          })
                        }
                      >
                        {
                          {
                            backup: tr('نسخة احتياطية', 'Back up'),
                            restore: tr('استيراد', 'Import'),
                            logs: tr('موقع سجل الأخطاء', 'Show log location'),
                            clear: tr('مسح السجل', 'Clear history'),
                          }[op]
                        }
                      </button>
                    ))}
                  </div>
                </details>
              )}
              {note && <small role="status">{note}</small>}
            </div>
            <div className="actions">
              <button disabled={busy || loading} onClick={probe}>
                {tr('إعادة الفحص', 'Refresh')}
              </button>
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  doWork(async () => {
                    const x = await api.preferences(pref)
                    refresh(x)
                    close()
                  })
                }
              >
                {page === 'welcome' ? tr('متابعة', 'Continue') : tr('حفظ', 'Save')}
              </button>
            </div>
          </>
        )}
        {page === 'guide' && (
          <div className="scroll guide">
            {guide.map(([title, text], i) => (
              <article key={title}>
                <b>
                  {i + 1}　{title}
                </b>
                <p>{text}</p>
              </article>
            ))}
          </div>
        )}
        {page === 'side' && loc && (
          <>
            <div className="actions">
              <Brand id={loc.id} />
              {lines.length > 0 && (
                <button
                  disabled={busy}
                  onClick={() =>
                    doWork(async () => {
                      if (await api.privacy({ op: 'side', loc })) setLines([])
                    })
                  }
                >
                  {tr('حذف المتابعة', 'Delete follow-up')}
                </button>
              )}
              <small>
                {tr(
                  'متابعة خاصة بهذا الرد، دون إرفاق الملفات من جديد',
                  'Private to this reply. Files are not reattached.',
                )}
              </small>
            </div>
            <div className="scroll messages">
              <details>
                <summary>{tr('الرد الأصلي', 'Original answer')}</summary>
                <StyledText text={original?.answer || ''} />
              </details>
              {lines.map((l) => (
                <div key={l.time}>
                  <p dir={textDir(l.question)}>{l.question}</p>
                  <article dir={textDir(l.answer)}>
                    <StyledText text={l.answer} />
                    <div>
                      <Copy text={l.answer} />
                      <button
                        className="link"
                        disabled={busy}
                        onClick={() => open({ page: 'share', loc, quote: l.answer })}
                      >
                        {tr('مشاركة الرد', 'Share reply')} ↗
                      </button>
                    </div>
                  </article>
                </div>
              ))}
              {busy && <p>{tr('بانتظار الرد…', 'Waiting…')}</p>}
              <div ref={bottom} />
            </div>
            <textarea
              maxLength={MAX_MESSAGE_CHARS}
              value={msg}
              dir={textDir(msg)}
              onChange={(e) => write(e.target.value)}
              placeholder={tr('اسأل', 'Ask') + ' ' + names[loc.id]}
              disabled={busy}
              onKeyDown={(e) => {
                if (e.metaKey && e.key === 'Enter') ask()
              }}
            />
            <div className="actions">
              <small>
                {tr('المستلم الوحيد', 'Only recipient')} · {names[loc.id]}
              </small>
              {busy ? (
                <button onClick={() => api.stop(loc.id)}>{tr('إيقاف', 'Stop')}</button>
              ) : (
                <button disabled={!msg.trim()} className="primary" onClick={ask}>
                  {tr('إرسال', 'Send')} ↑
                </button>
              )}
            </div>
          </>
        )}
        {page === 'share' && (
          <>
            <small>
              {tr(
                'راجع النص قبل إرساله. سيُحفظ ضمن المجلس ويمكن إدراجه في الملخص. لن تُرفق الملفات أو بقية المتابعة.',
                'This excerpt will be saved in the council and can be summarized. No files or other private messages will be attached.',
              )}
            </small>
            <textarea
              dir={textDir(quote)}
              className="quote"
              value={quote}
              onChange={(e) => edit(e.target.value)}
            />
            <div className="actions">
              {tools.map(({ id, version }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    disabled={!version}
                    checked={recipients.includes(id)}
                    onChange={() =>
                      setIds(
                        recipients.includes(id) ? recipients.filter((i) => i !== id) : [...recipients, id],
                      )
                    }
                  />{' '}
                  <Brand id={id} />
                </label>
              ))}
            </div>
            <textarea
              dir={textDir(msg)}
              value={msg}
              placeholder={tr('سؤال للمراجعين…', 'Ask reviewers…')}
              onChange={(e) => write(e.target.value)}
            />
            <div className="actions">
              <small>
                {quote.length + msg.length} / {MAX_SHARE_CHARS}
              </small>
              <button
                disabled={
                  busy || !recipients.length || !quote.trim() || quote.length + msg.length > MAX_SHARE_CHARS
                }
                className="primary"
                onClick={shareTo}
              >
                {tr('إرسال للمحددين', 'Send to selected')}
              </button>
            </div>
          </>
        )}
        {page === 'save' && (
          <>
            <div className="scroll fields">
              {(['title', 'project', 'reason', 'objection', 'revisit'] as const).map((key, i) => (
                <label key={key}>
                  {
                    [
                      tr('القرار', 'Decision'),
                      tr('المشروع', 'Project'),
                      tr('الأسباب', 'Reasons'),
                      tr('أقوى اعتراض', 'Strongest objection'),
                      tr('متى نراجع القرار؟', 'When to revisit?'),
                    ][i]
                  }
                  <textarea
                    value={d[key]}
                    dir={textDir(d[key])}
                    maxLength={i ? MAX_SIDE_CHARS : 300}
                    onChange={(e) => set({ ...d, [key]: e.target.value })}
                  />
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={d.links}
                  onChange={(e) => set({ ...d, links: e.target.checked })}
                />{' '}
                {tr('إرفاق نسخة من الردود الأصلية عند التصدير', 'Include original answers in export')}
              </label>
            </div>
            <button
              className="primary"
              disabled={busy || !d.title.trim()}
              onClick={() =>
                doWork(async () => {
                  const item = await api.record(d)
                  open({ page: 'register', key: item.key })
                })
              }
            >
              {tr('حفظ القرار', 'Save decision')}
            </button>
          </>
        )}
        {page === 'register' && (
          <>
            <input
              className="search"
              type="search"
              value={search}
              placeholder={tr('البحث في القرارات…', 'Search decisions…')}
              onChange={(e) => find(e.target.value)}
            />
            <div className="scroll ledger">
              {!cards.length && (
                <p>{tr('احفظ أول قرار من طاولة المجلس.', 'Save your first decision from the council.')}</p>
              )}
              {cards
                .filter((v) =>
                  [v.title, v.reason, v.objection, v.revisit, v.project]
                    .join(' ')
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                )
                .map((v) => (
                  <article key={v.key}>
                    <small>
                      {v.project} · {new Date(v.time).toLocaleDateString()}
                    </small>
                    <h2 dir={textDir(v.title)}>{v.title}</h2>
                    <StyledText text={v.reason} />
                    {v.objection && (
                      <p>
                        {tr('الاعتراض', 'Objection')} · {v.objection}
                      </p>
                    )}
                    {v.revisit && (
                      <p>
                        {tr('المراجعة', 'Revisit')} · {v.revisit}
                      </p>
                    )}
                    <div className="actions">
                      <button onClick={() => go(v)}>{tr('فتح المحادثة', 'Open conversation')}</button>
                      <button
                        onClick={() =>
                          doWork(async () => {
                            await api.exportFile(v.chat, v.key)
                          })
                        }
                      >
                        {tr('تصدير', 'Export')} Markdown
                      </button>
                    </div>
                  </article>
                ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
