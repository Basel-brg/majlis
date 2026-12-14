import { tr, names, Brand, pick } from './ui'
import type { Bridge, Config, Id } from '../types'
type Props = {
  info: Awaited<ReturnType<Bridge['init']>>
  c: Config
  setConfig: (c: Config) => void
  loading: boolean
  init: () => void
  confirm: () => Promise<void>
  error: (msg: string) => void
}
export function CouncilSetup({ info, c, setConfig, loading, init, confirm, error }: Props) {
  const brand = (id: Id) => <Brand id={id} />
  const modelName = (m: string) =>
    m === 'auto' ? tr('تلقائي', 'Automatic') : m.replace('gemini-4-', 'Gemini 4 ')
  const modes = getModes()
  const choices = c.choices
  const set = (changes: Partial<Config>) => setConfig({ ...c, ...changes })
  function toggle(id: Id) {
    const active = c.active.includes(id) ? c.active.filter((x) => x !== id) : [...c.active, id]
    set({
      active,
      judge: active.includes(c.judge) ? c.judge : active[0] || 'codex',
      mode: active.length < 2 && c.mode === 'debate' ? 'parallel' : c.mode,
    })
  }
  function change(id: Id, model: string, effort: string) {
    set({ choices: { ...choices, [id]: { model, effort } } })
  }
  const calls = c.active.length * (c.mode === 'debate' ? 1 + c.rounds : 1) + (c.mode === 'parallel' ? 0 : 1)
  return (
    <div className="intro">
      <h1>{tr('من يشارك في المجلس؟', 'Who should join?')}</h1>
      <p>
        {tr(
          'اختر الموديل ومستوى التفكير لكل أداة',
          'Select a model and reasoning level for each participant',
        )}
      </p>
      <article>
        {info.tools.map(({ id, version }) => {
          const { model, effort } = choices[id],
            opts = info.models[id]
          return (
            <div className="tool" key={id}>
              <label>
                <input
                  type="checkbox"
                  disabled={!version}
                  checked={c.active.includes(id)}
                  onChange={() => toggle(id)}
                />{' '}
                {brand(id)}
                <small>{version ? 'v' + version : tr('غير متاح', 'Unavailable')}</small>
              </label>
              <label>
                {tr('الموديل', 'Model')}
                <select
                  aria-label={id + ' model'}
                  value={model}
                  disabled={!version}
                  onChange={(e) => {
                    const m = e.target.value
                    change(id, m, opts[m]?.includes(effort) ? effort : (opts[m]?.[0] ?? effort))
                  }}
                >
                  {Object.keys(opts).map((m) => (
                    <option key={m} value={m}>
                      {modelName(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr('التفكير', 'Reasoning')}
                <select
                  aria-label={id + ' effort'}
                  value={effort}
                  disabled={!version}
                  onChange={(e) => change(id, model, e.target.value)}
                >
                  {opts[model]?.map((v) => (
                    <option key={v} value={v}>
                      {v === 'auto' ? tr('تلقائي', 'Automatic') : v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )
        })}
      </article>
      <div className="modes">
        {modeIds.map((m, i) => (
          <button
            key={m}
            disabled={i === 2 && c.active.length < 2}
            className={c.mode === m ? 'active' : ''}
            onClick={() => set({ mode: m })}
          >
            {modes[m]}
            <small>
              {
                [
                  tr('كل مشارك يرد وحده', 'Each replies separately'),
                  tr('مقارنة ومصادر وتوصية', 'Sources and recommendation'),
                  tr('نقد متبادل ثم ملخص', 'Critique, then synthesis'),
                ][i]
              }
            </small>
          </button>
        ))}
      </div>
      <div className="actions">
        {tr('كاتب الملخص', 'Summarizer')}
        <select
          aria-label={tr('الملخص', 'Summary')}
          value={c.judge}
          onChange={(e) => {
            const judge = pick(c.active, e.target.value)
            if (judge) set({ judge })
          }}
        >
          {c.active.map((id) => (
            <option value={id} key={id}>
              {names[id]}
            </option>
          ))}
        </select>
        {c.mode === 'debate' && (
          <select
            aria-label={tr('الجولات', 'Rounds')}
            value={c.rounds}
            onChange={(e) => set({ rounds: +e.target.value })}
          >
            <option value="1">{tr('جولة واحدة', 'One round')}</option>
            <option value="2">{tr('جولتان', 'Two rounds')}</option>
          </select>
        )}
        <small>
          {tr('الحد الأقصى لكل رسالة ·', 'Maximum calls per message ·')} {calls}
        </small>
      </div>
      <div className="actions">
        <button
          className="primary"
          disabled={loading || !c.active.length}
          onClick={async () => {
            try {
              await confirm()
            } catch {
              error(tr('تحقق من الخيارات', 'Check your selections'))
            }
          }}
        >
          {tr('متابعة', 'Continue')}
        </button>
        <button disabled={loading} onClick={init}>
          {tr('إعادة الفحص', 'Refresh')}
        </button>
      </div>
      <small>
        {tr(
          'قد يختلف توفر الخيارات حسب الحساب. الإعدادات تسري على الرسائل الجديدة.',
          'Availability depends on your plan. These settings apply to new messages.',
        )}
      </small>
    </div>
  )
}
const modeIds: readonly Config['mode'][] = ['parallel', 'summary', 'debate']
export function getModes(): Record<Config['mode'], string> {
  return {
    parallel: tr('ردود مستقلة', 'Independent answers'),
    summary: tr('ردود مع ملخص', 'Answers + summary'),
    debate: tr('نقاش بجولات', 'Debate'),
  }
}
