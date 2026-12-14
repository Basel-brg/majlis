import test from 'node:test'
import assert from 'node:assert/strict'
import { setLanguage, tr } from '../src/main/locale.ts'
import { limitMessage } from '../src/main/errors.ts'

test('main-process messages default to Arabic', () => {
  assert.equal(tr('عربي', 'English'), 'عربي')
})

test('main-process messages follow the English interface', () => {
  setLanguage('en')
  assert.equal(tr('عربي', 'English'), 'English')
  assert.equal(
    limitMessage('codex', 'You’ve hit your usage limit. Try again at 11:24 PM.'),
    'Your ChatGPT subscription has reached its usage limit. Try again at 11:24 PM.',
  )
  assert.equal(
    limitMessage('agy', 'RESOURCE_EXHAUSTED: Your quota will reset after 2h40m.'),
    'Your Gemini subscription has reached its usage limit. Try again in 2h40m.',
  )
  assert.equal(
    limitMessage('claude', 'rate limit exceeded'),
    'Your Claude subscription has reached its usage limit. Try again later.',
  )
  setLanguage('ar')
})
