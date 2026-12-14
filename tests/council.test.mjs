import assert from 'node:assert/strict'
import test from 'node:test'
import { argumentsFor } from '../src/main/engine.ts'
import { prompt, judgeRequest } from '../src/main/council.ts'
const config = { active: ['codex', 'agy', 'claude'] }
const a = { id: 'codex', answer: 'first opinion' },
  b = { id: 'agy', answer: 'second opinion' },
  c = { id: 'claude', error: 'failed', answer: 'ignore me' }
const t = { question: 'choose storage', config, stages: [[a, b, c]] }
test('independent historical context and shared critique', () => {
  const chat = {
    turns: [
      {
        ...t,
        question: 'old',
        stages: [
          [
            { ...a, answer: 'own history' },
            { ...b, answer: 'other history' },
          ],
        ],
      },
      t,
    ],
  }
  const initial = prompt(chat, 'codex', 0)
  assert.match(initial, /own history/)
  assert.doesNotMatch(initial, /other history|second opinion/)
  const debate = prompt(chat, 'codex', 1)
  assert.match(debate, /second opinion/)
  assert.doesNotMatch(debate, /ignore me|other history/)
})
test('only known sources are linked and missing votes are not unanimity', () => {
  const req = judgeRequest(t)
  const raw = (...refs) =>
    JSON.stringify({
      summary: 'a',
      recommendation: 'b',
      objection: 'c',
      findings: [{ topic: 'd', status: 'agree', refs: refs.map((ref) => ({ ref, stance: 'e' })) }],
    })
  const [item] = req.parse(raw('R1', 'R2')).findings
  assert.equal(item.status, 'partial')
  assert.deepEqual(item.refs.map((x) => x.ref).sort(), ['0:agy', '0:codex'])
  assert.equal(req.parse(raw('R1')).findings[0].status, 'unknown')
  assert.throws(() => req.parse(raw('R9')))
  assert.throws(() => req.parse(raw('R1', 'R1')))
  assert.doesNotMatch(req.question, /ignore me|codex|claude|agy/)
})
test('models and effort are CLI arguments, never user text', () => {
  assert.deepEqual(argumentsFor('agy', { model: 'gemini-4-carbon', effort: 'high' }).slice(-2), [
    '--model',
    'gemini-4-carbon-high',
  ])
  assert.deepEqual(argumentsFor('claude', { model: 'sonnet', effort: 'medium' }).slice(-4), [
    '--model',
    'sonnet',
    '--effort',
    'medium',
  ])
  assert.deepEqual(argumentsFor('codex', { model: 'gpt-test', effort: 'low' }).slice(-5), [
    '--model',
    'gpt-test',
    '-c',
    'model_reasoning_effort="low"',
    '-',
  ])
})
