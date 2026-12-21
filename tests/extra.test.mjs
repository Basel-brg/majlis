import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, privatePrompt, transcript, specMarkdown } from '../src/main/extra.ts'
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
test('specMarkdown includes roles, pins, latest report table, and chronological discussion', () => {
  const rich = {
    id: 'g1',
    kind: 'group',
    title: 'Checkout Redesign Plan',
    skill: { name: 'architecture-review', content: 'Review architecture.' },
    groupRoles: { codex: 'Backend lead', claude: 'Security reviewer', agy: '   ' },
    pins: [{ key: 'p1', turn: 0, author: 'claude', excerpt: 'Enforce server-side totals.' }],
    turns: [
      {
        question: 'First question',
        config: { active: ['codex', 'claude'] },
        stages: [
          [
            { id: 'codex', answer: 'First codex reply', busy: false, start: 0 },
            { id: 'claude', answer: 'Ignored error', error: 'timeout', busy: false, start: 0 },
            { id: 'agy', answer: 'Still running', busy: true, start: 0 },
          ],
        ],
        report: {
          summary: 'Old summary',
          recommendation: 'Old recommendation',
          objection: 'Old objection',
          findings: [],
        },
      },
      {
        question: 'Second question',
        quote: { turn: 0, author: 'codex', excerpt: 'First codex reply' },
        config: { active: ['codex', 'claude'] },
        stages: [
          [{ id: 'codex', answer: 'Second codex reply', busy: false, start: 1 }],
          [{ id: 'claude', answer: 'Round 2 critique', busy: false, start: 2 }],
        ],
        report: {
          summary: 'Final consensus reached.',
          recommendation: 'Use atomic DB transactions.',
          objection: 'Requires migration window.',
          findings: [
            {
              topic: 'Totals | Validation',
              status: 'agree',
              refs: [
                { ref: 'codex', stance: 'Server computes' },
                { ref: 'claude', stance: 'Verified' },
              ],
            },
          ],
        },
      },
    ],
  }
  const md = specMarkdown(rich)
  assert.match(md, /^# Checkout Redesign Plan/m)
  assert.match(md, /\*\*Skill:\*\* architecture-review/)
  assert.match(md, /`codex`: Backend lead/)
  assert.match(md, /`claude`: Security reviewer/)
  assert.doesNotMatch(md, /`agy`:/)
  assert.match(md, /## Summary\n\nFinal consensus reached\./)
  assert.doesNotMatch(md, /Old summary/)
  assert.match(md, /## Recommendation\n\nUse atomic DB transactions\./)
  assert.match(md, /## Strongest Objection\n\nRequires migration window\./)
  assert.match(md, /\| Topic \| Status \| Stances \|/)
  assert.match(md, /\| Totals \\\| Validation \| agree \| codex: Server computes · claude: Verified \|/)
  assert.match(md, /## Pinned Messages\n\n- \*\*claude\*\* \(#1\): Enforce server-side totals\./)
  assert.match(md, /### Turn 1/)
  assert.match(md, /### Turn 2/)
  assert.match(md, /> Quoted \(codex, #1\): First codex reply/)
  assert.match(md, /#### codex \(Round 1\)\n\nSecond codex reply/)
  assert.match(md, /#### claude \(Round 2\)\n\nRound 2 critique/)
  assert.doesNotMatch(md, /Ignored error/)
  assert.doesNotMatch(md, /Still running/)

  const minimal = specMarkdown({ id: 'm', title: 'Minimal', turns: [] })
  assert.equal(minimal, '# Minimal')
})
