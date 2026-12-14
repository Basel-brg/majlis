import type { Turn, Id } from '../types'
import { textDir } from '../direction.ts'
import { tr, names, Brand } from './ui'
export function AgreementMap({
  t,
  view,
  focus,
}: {
  t: Turn
  view: (n: number) => void
  focus: (key: string) => void
}) {
  if (!t.judge) return null
  const brand = (id: Id) => <Brand id={id} />
  const status = {
    agree: tr('✓ اتفاق', '✓ Agreement'),
    partial: tr('اتفاق جزئي', 'Partial agreement'),
    split: tr('⇄ خلاف', '⇄ Disagreement'),
    unknown: tr('غير محسوم', 'Unresolved'),
  }
  const report = t?.report
  const refReply = (key: string) => {
    const [stage, id] = key.split(':')
    return t?.stages[Number(stage)]?.find((r) => r.id === id)
  }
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
      {t.stages.flat().some((r) => r.error) && (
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
                {t.config.active.map((id) => (
                  <th key={id}>{brand(id)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.findings.map((f, i) => (
                <tr key={f.topic + ':' + i}>
                  <td>{f.topic}</td>
                  <td className={f.status}>{status[f.status]}</td>
                  {t.config.active.map((id) => {
                    const ref = f.refs.find((x) => refReply(x.ref)?.id === id)
                    return (
                      <td key={id}>
                        {ref ? (
                          <button
                            className="link"
                            title={tr('عرض الرد الأصلي', 'View original answer')}
                            onClick={() => {
                              view(Number(ref.ref.split(':')[0]))
                              focus(ref.ref)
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
            <div>{report.recommendation}</div>
            <small>{tr('أقوى اعتراض', 'Strongest objection')}</small>
            <div>{report.objection}</div>
          </div>
        </>
      )}
    </article>
  )
}
