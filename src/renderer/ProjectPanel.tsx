import { tr, pick, useEscape } from './ui'
import { textDir } from '../direction.ts'
import { useState } from 'react'
import { ids } from '../types'
import type {
  Bridge,
  Config,
  Project,
  Snapshot,
  Review,
  Turn,
  Id,
  Catalog,
  Tool,
  WorkspaceConfig,
} from '../types'
import { MAX_MESSAGE_CHARS } from '../limits.ts'

export const errorText = (e: unknown) => {
  const msg = String(e).split('Error: ').at(-1) ?? ''
  return /^[ء-ي]/.test(msg)
    ? msg
    : tr(
        'تعذّرت العملية. تحقق من المسارات وحالة المشروع وحاول مرة أخرى.',
        'Operation failed. Check the paths and repository state.',
      )
}
const names = { codex: 'Codex', claude: 'Claude', agy: 'Gemini' }
type Page = 'files' | 'plan' | 'diff'
export type Selection = { project: Project; snapshot?: Snapshot }
type Props = {
  autoTest: boolean
  api: Bridge
  page: Page
  close: () => void
  chat: string
  config: Config
  turn?: Turn
  models: Catalog
  tools: Tool[]
  selection?: Selection
  save: (v?: Selection) => void
  reviews: Review[]
  update: (r: Review) => void
  onLinkWorkspace?: (project: Project) => void
  activeWorkspace?: WorkspaceConfig
}
export default function ProjectPanel({
  autoTest,
  api,
  page,
  close,
  chat,
  config,
  turn,
  models,
  tools,
  selection,
  save,
  reviews,
  update,
  onLinkWorkspace,
  activeWorkspace,
}: Props) {
  const [test, setTest] = useState(autoTest)
  const [screen, go] = useState<Page>(page)
  const [project, setProject] = useState(selection?.project)
  const [snap, setSnap] = useState(selection?.snapshot)
  const [paths, select] = useState<string[]>(snap?.files.map((f) => f.path) ?? [])
  const [filter, search] = useState(''),
    [active, file] = useState(0)
  const [err, error] = useState(''),
    [pending, wait] = useState('')
  const [review, pickReview] = useState(reviews.find((x) => x.state === 'pending') ?? reviews[0])
  const [confirm, ask] = useState(false)
  const [plan, edit] = useState(
    turn?.report?.recommendation ??
      turn?.stages
        .flat()
        .filter((x) => x.answer && !x.error)
        .at(-1)?.answer ??
      '',
  )
  const [extra, add] = useState('')
  const [id, who] = useState<Id>(config.active[0] ?? config.judge)
  const [choice, configure] = useState(config.choices[id])
  const options = models[id]
  const results = project?.files.filter((p) => p.toLowerCase().includes(filter.toLowerCase())) ?? []
  const [limit, more] = useState(200)
  const newPaths = extra
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  async function work(label: string, fn: () => Promise<void>) {
    if (pending) return
    wait(label)
    error('')
    try {
      await fn()
    } catch (e) {
      error(errorText(e))
    } finally {
      wait('')
    }
  }
  function browse() {
    work(tr('اختيار المجلد', 'Choose folder'), async () => {
      const p = await api.pick()
      if (!p) return
      setProject(p)
      select([])
      setSnap(undefined)
      search('')
      save({ project: p })
      more(200)
    })
  }
  function change(p: string) {
    const next = paths.includes(p) ? paths.filter((x) => x !== p) : [...paths, p]
    if (next.length > 40) {
      error(tr('اختر حتى 40 ملفًا', 'Select up to 40 files'))
      return
    }
    setSnap(undefined)
    select(next)
    error('')
  }
  function preview() {
    if (!project) return
    work(tr('قراءة الملفات', 'Reading files'), async () => {
      const s = await api.preview(project.key, paths)
      setSnap(s)
      file(0)
    })
  }
  function done() {
    if (!snap || !project) return
    save({ project, snapshot: snap })
    if (page === 'plan') go('plan')
    else close()
  }
  function execute() {
    if (!snap) return
    work(tr('التنفيذ', 'Execution'), async () => {
      const r = await api.execute({
        test,
        key: snap.key,
        paths,
        digest: snap.digest,
        chat,
        plan,
        id,
        choice,
        newPaths,
      })
      update(r)
      pickReview(r)
      ask(false)
      go('diff')
    })
  }
  function decide(accept: boolean) {
    if (!review) return
    work(tr('تسجيل القرار', 'Saving decision'), async () => {
      const r = await api.decide(review.key, accept)
      update(r)
      pickReview(r)
      ask(false)
      if (accept) save(undefined)
    })
  }
  const disabled = !!pending
  useEscape(close, !disabled)
  const state = {
    pending: tr('بانتظار المراجعة', 'Pending review'),
    accepted: tr('تم التطبيق', 'Applied'),
    rejected: tr('مرفوض', 'Rejected'),
  }
  return (
    <div className="shade">
      <section role="dialog" aria-modal="true" className="projectPanel">
        <div className="top">
          <h2>
            {screen === 'files'
              ? tr('ملفات المشروع', 'Project files')
              : screen === 'plan'
                ? tr('اعتماد خطة التنفيذ', 'Review plan')
                : tr('مراجعة التغييرات', 'Review changes')}
          </h2>
          <button disabled={disabled} onClick={close}>
            {tr('إغلاق　×', 'Close ×')}
          </button>
        </div>
        {err && (
          <div role="alert" className="err">
            {err}
          </div>
        )}
        {screen === 'files' && (
          <>
            <div className="actions">
              <button onClick={browse} disabled={disabled}>
                {project
                  ? tr('تغيير المجلد', 'Change folder')
                  : tr('اختيار مجلد المشروع', 'Select project folder')}
              </button>
              <small dir="ltr" className="path">
                {project?.root}
              </small>
              <small>{project?.git ? 'Git' : project ? tr('للقراءة فقط', 'Read only') : ''}</small>
            </div>
            <small>
              {tr('ستصل النصوص المحددة إلى', 'Selected text goes to')}{' '}
              {page === 'plan' ? names[id] : config.active.map((x) => names[x]).join('، ')}{' '}
              {tr(
                'عند الإرسال. راجعها بحثًا عن أسرار. تُستبعد المسارات المخفية والروابط وأسماء حساسة شائعة.',
                'when submitted. Check for secrets. Hidden paths, symbolic links and common sensitive names are excluded.',
              )}
            </small>
            {project && (
              <div className="files">
                <article>
                  <input
                    className="search"
                    value={filter}
                    placeholder={tr('بحث باسم الملف أو المجلد', 'Search files and folders')}
                    onChange={(e) => {
                      search(e.target.value)
                      more(200)
                    }}
                  />
                  <div className="scroll" dir="ltr">
                    {results.slice(0, limit).map((p) => (
                      <label className="file" key={p}>
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={paths.includes(p)}
                          onChange={() => change(p)}
                        />
                        <span>{p}</span>
                      </label>
                    ))}
                    {results.length > limit && (
                      <button onClick={() => more(limit + 200)}>{tr('عرض المزيد', 'Show more')}</button>
                    )}
                    {!results.length && <small>{tr('لا توجد ملفات مطابقة', 'No matching files')}</small>}
                  </div>
                  <small>
                    {paths.length} {tr('/ 40 محدد ·', '/ 40 selected ·')}{' '}
                    {project.limited
                      ? tr('قائمة جزئية', 'Partial list')
                      : project.files.length + ' ' + tr('ملف', 'files')}{' '}
                  </small>
                </article>
                <article>
                  {snap ? (
                    <>
                      <div className="actions">
                        <select value={active} dir="ltr" onChange={(e) => file(+e.target.value)}>
                          {snap.files.map((x, i) => (
                            <option value={i} key={x.path}>
                              {x.path}
                            </option>
                          ))}
                        </select>
                        <small>{snap.bytes.toLocaleString()} B</small>
                      </div>
                      <pre className="scroll" dir="ltr">
                        {snap.files[active]?.text || tr('ملف فارغ', 'Empty file')}
                      </pre>
                    </>
                  ) : (
                    <div className="empty">
                      <b>{tr('معاينة ما سيصل للموديلات', 'Preview attachments')}</b>
                      <p>{tr('اختر ملفات نصية ثم اضغط «معاينة»', 'Select text files and choose Preview')}</p>
                      <small>
                        {tr('حتى 4 ميجابايت للملف و8 ميجابايت للمجموع', 'Up to 4 MB per file and 8 MB total')}
                      </small>
                    </div>
                  )}
                </article>
              </div>
            )}
            <div className="actions bottom">
              <button disabled={disabled || !paths.length} onClick={preview}>
                {tr('معاينة', 'Preview')}
              </button>
              <button
                disabled={disabled}
                onClick={() => {
                  save(undefined)
                  close()
                }}
              >
                {tr('إزالة المرفقات', 'Remove files')}
              </button>
              {project && onLinkWorkspace && (
                <button
                  type="button"
                  className={
                    activeWorkspace?.root === project.root ? 'active workspace-link' : 'workspace-link'
                  }
                  disabled={disabled}
                  onClick={() => {
                    onLinkWorkspace(project)
                    close()
                  }}
                >
                  {tr('📁 فتح المجلد للوكلاء (بلا حد حجم)', '📁 Open Folder for Agents (no size limit)')}
                </button>
              )}
              <button className="primary" disabled={disabled || !snap} onClick={done}>
                {page === 'plan' ? tr('العودة للخطة', 'Back to plan') : tr('تأكيد الملفات', 'Confirm files')}
              </button>
            </div>
          </>
        )}
        {screen === 'plan' && (
          <>
            <div className="actions">
              <button
                disabled={disabled}
                onClick={() => {
                  go('files')
                  error('')
                }}
              >
                {tr('تحديد الملفات', 'Select files')}
              </button>
              <small className="path" dir="ltr">
                {snap?.root ?? tr('اختر مجلد Git وملفات التنفيذ', 'Choose a Git repository and files')}
              </small>
            </div>
            <div className="plan scroll">
              <small>
                {tr(
                  'المنفّذ يقرأ الملفات المحددة فقط حتى 40 ملفًا و256 كيلوبايت. يقترح تعديلات نصية ولا يتصفّح المشروع أو يشغّل الاختبارات بنفسه.',
                  'The executor receives up to 40 selected files, 256 KB total. It proposes text edits without browsing the repository or running tests.',
                )}
              </small>
              <label>
                {tr('الخطة المعتمدة', 'Approved plan')}
                <select
                  aria-label={tr('مصدر الخطة', 'Plan source')}
                  defaultValue=""
                  disabled={disabled}
                  onChange={(e) => edit(e.target.value)}
                >
                  <option value="" disabled>
                    {tr('نسخ من رد أو توصية', 'Copy from an answer or recommendation')}
                  </option>
                  {turn?.report && (
                    <option value={turn.report.recommendation}>{tr('توصية المجلس', 'Recommendation')}</option>
                  )}
                  {turn?.stages.map((stage, i) =>
                    stage
                      .filter((r) => !r.error && r.answer)
                      .map((r) => (
                        <option key={i + r.id} value={r.answer}>
                          {names[r.id]} ·{' '}
                          {i ? tr('جولة', 'Round') + ' ' + i : tr('الرأي الأول', 'Initial answer')}
                        </option>
                      )),
                  )}
                </select>
              </label>
              <textarea
                dir={textDir(plan)}
                className="planText"
                disabled={disabled}
                maxLength={MAX_MESSAGE_CHARS}
                aria-label={tr('الخطة', 'Plan')}
                value={plan}
                onChange={(e) => edit(e.target.value)}
              />
              <div className="actions">
                <label>
                  {tr('المنفّذ', 'Executor')}
                  <select
                    disabled={disabled}
                    aria-label={tr('المنفذ', 'Executor')}
                    value={id}
                    onChange={(e) => {
                      const k = pick(ids, e.target.value)
                      if (!k) return
                      who(k)
                      configure(config.choices[k])
                    }}
                  >
                    {tools
                      .filter((x) => x.version)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {names[x.id]}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {tr('الموديل', 'Model')}
                  <select
                    disabled={disabled}
                    aria-label={tr('موديل التنفيذ', 'Execution model')}
                    value={choice.model}
                    onChange={(e) => {
                      const model = e.target.value
                      configure({
                        model,
                        effort: options[model]?.includes(choice.effort)
                          ? choice.effort
                          : (options[model]?.[0] ?? choice.effort),
                      })
                    }}
                  >
                    {Object.keys(options).map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {tr('التفكير', 'Reasoning')}
                  <select
                    disabled={disabled}
                    aria-label={tr('تفكير التنفيذ', 'Execution effort')}
                    value={choice.effort}
                    onChange={(e) => configure({ ...choice, effort: e.target.value })}
                  >
                    {options[choice.model]?.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              </div>
              <small>
                {tr('ملفات يقرأها المنفّذ ويستطيع تعديلها', 'Files the executor can read and modify')}
              </small>
              <div className="pills" dir="ltr">
                {snap?.files.map((f) => (
                  <code key={f.path}>{f.path}</code>
                ))}
              </div>
              <small>
                {tr(
                  'ملفات جديدة مسموح بإنشائها، اختياري. أدخل مسارًا نسبيًا لكل سطر.',
                  'Optional new files. Enter one relative path per line.',
                )}
              </small>
              <textarea
                disabled={disabled}
                dir="ltr"
                placeholder="src/example.ts"
                value={extra}
                onChange={(e) => add(e.target.value)}
              />
            </div>
            <label className="test">
              <input
                type="checkbox"
                checked={test}
                disabled={disabled}
                onChange={(e) => setTest(e.target.checked)}
              />{' '}
              {tr(
                'تشغيل اختبارات المشروع المعزولة بعد التنفيذ · للمشاريع الموثوقة فقط',
                'Run isolated tests after implementation · trusted projects only',
              )}
            </label>
            <small>
              {tr('أرسل الخطة والملفات إلى', 'Only this provider receives the plan and files:')} {names[id]}{' '}
              {tr(
                'وحده. سيجهّز التطبيق التعديلات في Worktree منفصل. يتطلب فرعًا نظيفًا وملفات يتتبعها Git.',
                'The app prepares a separate worktree. Requires a clean branch and tracked files.',
              )}
            </small>
            <div className="actions">
              {pending === tr('التنفيذ', 'Execution') ? (
                <button onClick={() => api.stop(id)}>{tr('إيقاف التنفيذ', 'Stop execution')}</button>
              ) : (
                <small>
                  {snap && !project?.git ? tr('اختر جذر مستودع Git', 'Select a Git repository root') : ''}
                </small>
              )}
              <button
                className="primary"
                disabled={
                  disabled ||
                  !snap ||
                  !project?.git ||
                  !plan.trim() ||
                  plan.length > MAX_MESSAGE_CHARS ||
                  newPaths.length > 12
                }
                onClick={execute}
              >
                {pending === tr('التنفيذ', 'Execution')
                  ? tr('جارٍ التنفيذ…', 'Working…')
                  : tr('اعتماد الخطة وبدء التنفيذ', 'Approve plan and run')}
              </button>
            </div>
          </>
        )}
        {screen === 'diff' && review && (
          <>
            <div className="actions">
              <select
                disabled={disabled}
                value={review.key}
                onChange={(e) => {
                  pickReview(reviews.find((r) => r.key === e.target.value))
                  ask(false)
                  error('')
                }}
              >
                {reviews.map((r) => (
                  <option key={r.key} value={r.key}>
                    {state[r.state]} · {names[r.id]} · {new Date(r.when).toLocaleString('ar')}
                  </option>
                ))}
              </select>
              <small dir="ltr">
                {review.branch} · {review.base.slice(0, 8)} · {review.choice.model} / {review.choice.effort}
              </small>
            </div>
            <small className="path" dir="ltr">
              {review.root}
            </small>
            <details>
              <summary>
                {tr('الخطة وملاحظات المنفّذ · عدد الملفات', 'Plan and notes · Files')} {review.paths.length}
              </summary>
              <div className="scroll details">
                {review.plan}
                <hr />
                {review.note}
                <br />
                <code dir="ltr">{review.worktree}</code>
              </div>
            </details>
            <div className="actions">
              <small>
                {review.checks
                  ? review.checks.status === 'pass'
                    ? tr('✓ نجحت الاختبارات', '✓ Checks passed')
                    : review.checks.status === 'failed'
                      ? tr('فشلت الاختبارات', 'Checks failed')
                      : tr('تعذّر إجراء الاختبار', 'Checks unavailable')
                  : tr('لم تُشغّل الاختبارات', 'Checks not run')}
              </small>
              {review.state === 'pending' && (
                <button
                  disabled={disabled}
                  onClick={() =>
                    work('test', async () => {
                      const r = await api.testReview(review.key)
                      pickReview(r)
                      update(r)
                      ask(false)
                    })
                  }
                >
                  {pending === 'test'
                    ? tr('جارٍ الاختبار…', 'Running checks…')
                    : tr('تشغيل الاختبارات المعزولة', 'Run isolated tests')}
                </button>
              )}
              {pending === 'test' && (
                <button onClick={() => void api.stop(review.id).catch(() => undefined)}>
                  {tr('إيقاف الاختبار', 'Stop checks')}
                </button>
              )}
            </div>
            {review.checks?.reason && (
              <p role="status">
                {
                  {
                    dependencies: tr(
                      'تعذّر تحميل مكتبة أو أداة. نسخة الاختبار المعزولة تشمل الملفات المتتبّعة فقط.',
                      'Missing module or tool. The isolated copy includes tracked files only.',
                    ),
                    empty: tr('لم تُكتشف اختبارات مدعومة', 'No supported tests detected'),
                    environment: tr('تعذّر إكمال الاختبار في البيئة المعزولة', 'Blocked by test environment'),
                    cancelled: tr('أُوقف الاختبار', 'Checks cancelled'),
                    timeout: tr('انتهت مهلة الاختبار', 'Checks timed out'),
                  }[review.checks.reason]
                }
              </p>
            )}
            {review.checks && (
              <details>
                <summary>
                  {tr('نتيجة الاختبار ·', 'Test output ·')} {review.checks.command}
                </summary>
                <pre dir="ltr" className="details">
                  {review.checks.log}
                </pre>
              </details>
            )}
            <div className="scroll patch" dir="ltr">
              {review.patch.split('\n').map((l, i) => (
                <div
                  key={review.key + ':' + i}
                  className={
                    l.startsWith('diff --git')
                      ? 'filename'
                      : l.startsWith('+')
                        ? 'plus'
                        : l.startsWith('-')
                          ? 'minus'
                          : l.startsWith('@@')
                            ? 'chunk'
                            : ''
                  }
                >
                  {l || ' '}
                </div>
              ))}
            </div>
            {review.state === 'pending' ? (
              <>
                <small>
                  {confirm
                    ? tr(
                        'سيتم تطبيق الفرق المعروض على ملفات الفرع الحالي دون تجهيزها أو عمل commit.',
                        'This applies the displayed diff to your branch without staging or committing changes.',
                      )
                    : tr(
                        'الملفات الأصلية لم تتغير. راجع الفرق قبل تطبيقه. يمكنك إغلاق النافذة والعودة للمراجعة لاحقًا.',
                        'Original files are unchanged. Review the diff before applying. You may close this view and return later.',
                      )}
                </small>
                <div className="actions">
                  {confirm ? (
                    <button disabled={disabled} onClick={() => ask(false)}>
                      {tr('رجوع', 'Back')}
                    </button>
                  ) : (
                    <button className="reject" disabled={disabled} onClick={() => decide(false)}>
                      {tr('رفض التغييرات', 'Reject changes')}
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={disabled}
                    onClick={() => (confirm ? decide(true) : ask(true))}
                  >
                    {confirm
                      ? tr('تأكيد التطبيق على المشروع', 'Confirm application')
                      : tr('قبول التغييرات', 'Accept changes')}
                  </button>
                </div>
              </>
            ) : (
              <div className="decision">
                {review.state === 'accepted'
                  ? tr(
                      'تم تطبيق التعديلات على ملفاتك دون commit أو push.',
                      'Applied locally without a commit or push.',
                    )
                  : tr('تم رفض التغييرات. لم يتغيّر مشروعك.', 'Changes rejected. The project is unchanged.')}
                {review.retained && (
                  <p>{tr('تحقق من نسخة العمل المنفصلة.', 'Check the separate worktree.')}</p>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
