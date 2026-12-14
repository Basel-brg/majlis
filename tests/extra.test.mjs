import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, privatePrompt, transcript } from '../src/main/extra.ts'
import { prompt, judgeRequest } from '../src/main/council.ts'
const reply = { id: 'codex', answer: 'own reply' }
const turn = {
  question: 'original',
  stages: [[reply, { id: 'agy', answer: 'other reply' }]],
  config: { active: ['codex', 'agy'] },
}
const chat = { id: 'x', turns: [turn], title: 'title' }
test('side history stays out of normal prompts, summaries and exports', () => {
  const s = privatePrompt(
    chat,
    { chat: 'x', turn: 0, stage: 0, id: 'codex' },
    [{ question: 'only private', answer: 'private answer' }],
    'continue',
  )
  assert.match(s, /own reply/)
  assert.match(s, /only private/)
  assert.doesNotMatch(s, /other reply/)
  assert.doesNotMatch(
    prompt(chat, 'agy', 0) + judgeRequest(turn).question + transcript(chat),
    /private answer/,
  )
})
test('search opens matching reply and stage', () => {
  const [m] = matches({ id: 'x', title: 'title', updated: 0 }, chat, 'OTHER')
  assert.equal(m.source, 'agy')
  assert.equal(m.turn, 0)
  assert.equal(m.stage, 0)
})
