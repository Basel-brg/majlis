import test from 'node:test'
import assert from 'node:assert/strict'
import { limitMessage } from '../src/main/errors.ts'

test('codex usage limit names the subscription and the retry time from the CLI', () => {
  const raw =
    'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 11:24 PM.'
  assert.equal(
    limitMessage('codex', raw),
    'انتهى حد الاستخدام في اشتراك ChatGPT حاليًا. حاول مرة أخرى الساعة 11:24 PM.',
  )
})

test('claude and gemini limits keep the reset time as written by the tool', () => {
  assert.equal(
    limitMessage('claude', "You've hit your limit · resets 3pm (Asia/Riyadh)"),
    'انتهى حد الاستخدام في اشتراك Claude حاليًا. حاول مرة أخرى الساعة 3pm (Asia/Riyadh).',
  )
  assert.equal(
    limitMessage('agy', 'RESOURCE_EXHAUSTED: Your quota will reset after 2h40m.'),
    'انتهى حد الاستخدام في اشتراك Gemini حاليًا. حاول مرة أخرى بعد 2h40m.',
  )
})

test('limit without a time still explains the cause; other errors are not limits', () => {
  assert.equal(
    limitMessage('codex', 'stream error: 429 Too Many Requests'),
    'انتهى حد الاستخدام في اشتراك ChatGPT حاليًا. حاول مرة أخرى لاحقًا.',
  )
  assert.equal(limitMessage('codex', 'model gpt-x is not supported'), undefined)
  assert.equal(limitMessage('claude', ''), undefined)
})

test('a long raw line after "reset in" is never pasted into the message', () => {
  const raw = 'quota exceeded; reset in ' + '{"error":"x","details":"' + 'y'.repeat(200) + '"}'
  assert.equal(limitMessage('agy', raw), 'انتهى حد الاستخدام في اشتراك Gemini حاليًا. حاول مرة أخرى لاحقًا.')
})
