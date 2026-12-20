import type { Chat, Turn, Id } from '../types'
import { textDir } from '../direction.ts'
import { tr, names, Brand } from './ui'

type ParsedRef = { turn?: number; stage: number; id: string }

function parseRef(key: string): ParsedRef | undefined {
  const parts = key.split(':')
  if (parts.length === 3) {
    const turn = Number(parts[0])
    const stage = Number(parts[1])
    const id = parts[2]
    if (!Number.isInteger(turn) || !Number.isInteger(stage) || !id) return undefined
    return { turn, stage, id }
  }
  if (parts.length === 2) {
    const stage = Number(parts[0])
    const id = parts[1]
    if (!Number.isInteger(stage) || !id) return undefined
    return { stage, id }
  }
  return undefined
}

export function AgreementMap({
  t,
  chat,
  view,
  focus,
  onJump,
}: {
  t: Turn
  chat?: Chat
  view: (n: number) => void
  focus: (key: string) => void
  onJump?: (ref: string) => void
}) {
  if (!t.judge) return null
  const brand = (id: Id) => <Brand id={id} />
  const status = {
    agree: tr('✓ اتفاق', '✓ Agreement'),
    partial: tr('اتفاق جزئي', 'Partial agreement'),
    split: tr('⇄ خلاف', '⇄ Disagreement'),
    unknown: tr('غير محسوم', 'Unresolved'),
  }
  const report = t.report
  const refReply = (key: string) => {
    const parsed = parseRef(key)
    if (!parsed) return undefined
    const targetTurn = parsed.turn !== undefined ? chat?.turns[parsed.turn] : t
    return targetTurn?.stages[parsed.stage]?.find((r) => r.id === parsed.id)
  }
  const activeIds: Id[] = chat
    ? Array.from(new Set([...t.config.active, ...chat.turns.flatMap((turn) => turn.config.active)]))
    : t.config.active
  const hasIncomplete = (chat ? chat.turns : [t]).some((turn) => turn.stages.flat().some((r) => r.error))
  return (
    <article className="map">
      <small>
        {tr('الملخّص ·', 'Summary ·')} {names[t.judge.id]}
        {' · '}
        {t.judge.busy
          ? tr('جارٍ مقارنة الآراء…', 'Comparing answers…')
          : t.judge.elapsed
            ? Math.round(t.judge.elapsed / 1000) + ' ' + tr('ث', 's')
            : ''}
      </small>
      {t.judge.error && (
        <div className="err">
          {t.judge.error}
          <div dir={textDir(t.judge.answer)} className="raw">
            {t.judge.answer}
          </div>
        </div>
      )}
      {hasIncomplete && (
        <p className="err">
          {tr(
            'تشمل المقارنة الردود المكتملة فقط. لم تكتمل بعض الطلبات.',
            'Only completed answers were compared. Some requests did not finish.',
          )}
        </p>
      )}
      {report && (
        <>
          <div dir={textDir(report.summary)}>{report.summary}</div>
          <table>
            <thead>
              <tr>
                <th>{tr('الموضوع', 'Topic')}</th>
                <th>{tr('الحالة', 'Status')}</th>
                {activeIds.map((id) => (
                  <th key={id}>{brand(id)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.findings.map((f, i) => (
                <tr key={f.topic + ':' + i}>
                  <td>{f.topic}</td>
                  <td className={f.status}>{status[f.status]}</td>
                  {activeIds.map((id) => {
                    const ref = f.refs.find((x) => refReply(x.ref)?.id === id)
                    return (
                      <td key={id}>
                        {ref ? (
                          <button
                            className="link"
                            title={tr('عرض الرد الأصلي', 'View original answer')}
                            onClick={() => {
                              if (onJump) {
                                onJump(ref.ref)
                              } else {
                                const parsed = parseRef(ref.ref)
                                view(parsed ? parsed.stage : Number(ref.ref.split(':')[0]))
                                focus(ref.ref)
                              }
                            }}
                          >
                            {ref.stance} ↗
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="decision">
            <b>{tr('توصية المجلس', 'Recommendation')}</b>
            <div dir={textDir(report.recommendation)}>{report.recommendation}</div>
            <small>{tr('أقوى اعتراض', 'Strongest objection')}</small>
            <div dir={textDir(report.objection)}>{report.objection}</div>
          </div>
        </>
      )}
    </article>
  )
}
