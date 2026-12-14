import type { Id } from '../types'
import { MAX_RETRY_TEXT_CHARS } from '../limits.ts'
import { tr } from './locale.ts'

const subscription: Record<Id, string> = { codex: 'ChatGPT', claude: 'Claude', agy: 'Gemini' }
const limit =
  /usage limit|hit your limit|limit reached|quota|rate.?limit|\b429\b|resource.?exhausted|out of credits/i
const end = '(?=\\.\\s|\\.?\\s*$)'
const text = '([^\\n]{1,' + MAX_RETRY_TEXT_CHARS + '}?)'
const after = new RegExp('(?:try again|retry|reset) (?:in|after) ' + text + end, 'im')
const at = new RegExp('(?:(?:try again|retry) at|resets?(?: at)?) ' + text.replace('\\n', '\\n·') + end, 'im')
const epoch = /\|(\d{10})\b/

function retry(error: string) {
  const wait = after.exec(error)?.[1]
  if (wait) return tr('بعد ', 'in ') + wait.trim()
  const time = at.exec(error)?.[1]
  if (time) return tr('الساعة ', 'at ') + time.trim()
  const seconds = epoch.exec(error)?.[1]
  if (seconds)
    return (
      tr('الساعة ', 'at ') +
      new Date(Number(seconds) * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    )
  return tr('لاحقًا', 'later')
}

/** Clear message, in the interface language, for an exhausted subscription, keeping the retry time the CLI reported. */
export function limitMessage(id: Id, error: string): string | undefined {
  if (!limit.test(error)) return
  const name = subscription[id]
  return tr(
    'انتهى حد الاستخدام في اشتراك ' + name + ' حاليًا. حاول مرة أخرى ' + retry(error) + '.',
    'Your ' + name + ' subscription has reached its usage limit. Try again ' + retry(error) + '.',
  )
}
