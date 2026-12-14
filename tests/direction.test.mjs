import test from 'node:test'
import assert from 'node:assert/strict'
import { textDir } from '../src/direction.ts'

test('Arabic replies stay right-to-left even when they start with an English word', () => {
  assert.equal(textDir('React هو الخيار الأفضل هنا لأن الفريق يعرفه'), 'rtl')
  assert.equal(textDir('**Electron** مناسب للتطبيق المحلي'), 'rtl')
})

test('code and English text are not forced right-to-left', () => {
  assert.equal(textDir('Use React because the team knows it'), 'auto')
  assert.equal(textDir('الحل:\n```ts\nconst value = computeSomethingLong(input, options)\n```'), 'rtl')
  assert.equal(textDir('Run `npm run verify` before merging, then ship'), 'auto')
  assert.equal(textDir(''), 'auto')
})
