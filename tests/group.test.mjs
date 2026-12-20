import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  parseMentions,
  groupSpeakingOrder,
  groupPrompt,
  groupJudgeRequest,
  groupSources,
} from '../src/main/council.ts'
import { transcript } from '../src/main/extra.ts'
import { openStore } from '../src/main/storage.ts'
import { defaults } from '../src/main/catalog.ts'
import { chatSchema, groupModeSchema, groupRolesSchema, pinnedMessageSchema } from '../src/main/schemas.ts'
import { MAX_PINS, MAX_ROLE_CHARS } from '../src/limits.ts'

const activeAll = ['codex', 'claude', 'agy']
const reply = (id, answer, extra = {}) => ({
  id,
  answer,
  busy: false,
  start: 1,
  ...extra,
})

test('parseMentions resolves aliases, preserves unique order, ignores code blocks/emails, and filters inactive', () => {
  assert.deepEqual(parseMentions('@codex check this', activeAll), ['codex'])
  assert.deepEqual(parseMentions('ask @gemini and @Claude then @gemini again', activeAll), ['agy', 'claude'])
  assert.deepEqual(
    parseMentions(
      '```\n@codex in fence\n```\ninline `@claude` email user@agy.dev real @GEMINI @agy',
      activeAll,
    ),
    ['agy'],
  )
  assert.deepEqual(parseMentions('@claude @codex @gemini', ['codex', 'agy']), ['codex', 'agy'])
  assert.deepEqual(parseMentions('no mentions here', activeAll), [])
})

test('groupSpeakingOrder honors mentions override, rotates by default, and supports fixed order', () => {
  const baseChat = {
    id: randomUUID(),
    title: 'Group',
    kind: 'group',
    turns: [{ question: 'q0', config: { ...defaults, active: activeAll }, stages: [] }],
  }
  assert.deepEqual(groupSpeakingOrder(baseChat, activeAll, ['agy', 'codex']), ['agy', 'codex'])
  assert.deepEqual(groupSpeakingOrder({ ...baseChat, turns: [] }, activeAll, []), ['codex', 'claude', 'agy'])
  assert.deepEqual(groupSpeakingOrder(baseChat, activeAll, []), ['codex', 'claude', 'agy'])
  const turn2 = {
    ...baseChat,
    turns: [...baseChat.turns, { question: 'q1', config: { ...defaults, active: activeAll }, stages: [] }],
  }
  assert.deepEqual(groupSpeakingOrder(turn2, activeAll, []), ['claude', 'agy', 'codex'])
  assert.deepEqual(groupSpeakingOrder({ ...turn2, groupOrder: 'fixed' }, activeAll, []), [
    'codex',
    'claude',
    'agy',
  ])
})

test('groupPrompt injects skill once on first turn, sends only delta on resume, and includes quote', () => {
  const chat = {
    id: randomUUID(),
    title: 'Group',
    kind: 'group',
    skill: { name: 'brainstorming', content: 'Explore tradeoffs carefully.' },
    sessions: {
      claude: { id: 'session-claude-1', seenTurn: 0 },
    },
    turns: [
      {
        question: 'Turn 0 question',
        config: { ...defaults, active: activeAll },
        stages: [
          [
            reply('codex', 'Codex turn 0 seen'),
            reply('claude', 'Claude own turn 0'),
            reply('agy', 'Gemini turn 0 unseen after claude'),
          ],
        ],
      },
      {
        question: 'Turn 1 question',
        config: { ...defaults, active: activeAll },
        stages: [[reply('codex', 'Codex turn 1 unseen')]],
      },
      {
        question: 'Turn 2 question',
        quote: { turn: 0, author: 'agy', excerpt: 'Gemini turn 0 unseen after claude' },
        config: { ...defaults, active: activeAll },
        stages: [[reply('codex', 'Codex earlier in turn 2')]],
      },
    ],
  }

  const first = groupPrompt(chat, 'codex', 0, [], { resume: false, isFirstForAgent: true })
  assert.match(first, /<GROUP_SKILL name="brainstorming">/)
  assert.match(first, /Explore tradeoffs carefully\./)
  assert.match(first, /Turn 0 question/)

  const resumed = groupPrompt(chat, 'claude', 2, [reply('codex', 'Codex earlier in turn 2')], {
    resume: true,
    isFirstForAgent: false,
  })
  assert.doesNotMatch(resumed, /<GROUP_SKILL/)
  assert.doesNotMatch(resumed, /Turn 0 question/)
  assert.doesNotMatch(resumed, /Codex turn 0 seen/)
  assert.doesNotMatch(resumed, /Claude own turn 0/)
  assert.match(resumed, /Gemini turn 0 unseen after claude/)
  assert.match(resumed, /Turn 1 question/)
  assert.match(resumed, /Codex turn 1 unseen/)
  assert.match(resumed, /Codex earlier in turn 2/)
  assert.match(resumed, /Quoted message \(turn 0, agy\)/)
  assert.match(resumed, /Turn 2 question/)

  const catchup = groupPrompt(chat, 'agy', 2, [reply('codex', 'Codex earlier in turn 2')], {
    resume: false,
    isFirstForAgent: true,
  })
  assert.match(catchup, /<GROUP_SKILL name="brainstorming">/)
  assert.match(catchup, /Turn 0 question/)
  assert.match(catchup, /Codex turn 0 seen/)
  assert.match(catchup, /Turn 1 question/)
  assert.match(catchup, /Codex earlier in turn 2/)
})

test('groupJudgeRequest cites multi-turn refs, rejects invalid/duplicate refs, and requires >= 2 agents', () => {
  const oneAgentChat = {
    id: randomUUID(),
    title: 'Solo',
    kind: 'group',
    turns: [
      {
        question: 'q0',
        config: { ...defaults, active: activeAll },
        stages: [[reply('codex', 'only codex')]],
      },
      {
        question: 'q1',
        config: { ...defaults, active: activeAll },
        stages: [[reply('codex', 'still only codex')]],
      },
    ],
  }
  assert.throws(() => groupJudgeRequest(oneAgentChat))

  const chat = {
    id: randomUUID(),
    title: 'Multi',
    kind: 'group',
    turns: [
      {
        question: 'choose db',
        config: { ...defaults, active: activeAll },
        stages: [[reply('codex', 'prefer sqlite'), reply('agy', 'failed', { error: 'boom' })]],
      },
      {
        question: 'what about scale',
        config: { ...defaults, active: activeAll },
        stages: [[reply('claude', 'prefer postgres')]],
      },
    ],
  }
  assert.deepEqual(
    groupSources(chat).map((s) => s.key),
    ['0:0:codex', '1:0:claude'],
  )
  const req = groupJudgeRequest(chat)
  assert.doesNotMatch(req.question, /boom|codex|claude|agy/)
  const raw = (...refs) =>
    JSON.stringify({
      summary: 's',
      recommendation: 'r',
      objection: 'o',
      findings: [{ topic: 'db', status: 'agree', refs: refs.map((ref) => ({ ref, stance: 'st' })) }],
    })
  const report = req.parse(raw('R1', 'R2'))
  assert.equal(report.findings[0].status, 'partial')
  assert.deepEqual(report.findings[0].refs.map((x) => x.ref).sort(), ['0:0:codex', '1:0:claude'])
  assert.equal(req.parse(raw('R1')).findings[0].status, 'unknown')
  assert.throws(() => req.parse(raw('R9')))
  assert.throws(() => req.parse(raw('R1', 'R1')))
})

test('group transcript formats dialogue with skill and quote; storage list returns chat kind', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'majlis-group-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const s = openStore(join(dir, 'council.sqlite'))
  const groupChat = {
    id: randomUUID(),
    title: 'Design Group',
    kind: 'group',
    groupOrder: 'rotate',
    skill: { name: 'brainstorming', content: 'Think first.' },
    turns: [
      {
        question: 'Hello group',
        config: defaults,
        stages: [[reply('codex', 'Hi from codex'), reply('claude', 'Hi from claude')]],
      },
      {
        question: 'Follow up',
        quote: { turn: 0, author: 'codex', excerpt: 'Hi from codex' },
        config: defaults,
        stages: [[reply('agy', 'Hi from gemini')]],
      },
    ],
  }
  const councilChat = {
    id: randomUUID(),
    title: 'Legacy Council',
    turns: [
      {
        question: 'Compare',
        config: defaults,
        stages: [[reply('codex', 'A')]],
      },
    ],
  }
  s.storeChat(groupChat)
  s.storeChat(councilChat)
  const listed = s.list()
  assert.equal(listed.find((e) => e.id === groupChat.id)?.kind, 'group')
  assert.equal(listed.find((e) => e.id === councilChat.id)?.kind, undefined)
  const md = transcript(groupChat)
  assert.match(md, /> Skill: brainstorming/)
  assert.match(md, /> Quoted \(codex, #1\): Hi from codex/)
  assert.match(md, /## User\n\nHello group/)
  assert.match(md, /### codex\n\nHi from codex/)
  s.db.close()
})

test('groupPrompt injects group role when requested and omits it otherwise', () => {
  const chat = {
    id: randomUUID(),
    title: 'Roles',
    kind: 'group',
    groupRoles: { codex: 'Security reviewer', claude: '   ' },
    rolesVersion: 1,
    turns: [{ question: 'Audit this design', config: { ...defaults, active: activeAll }, stages: [] }],
  }
  const withRole = groupPrompt(chat, 'codex', 0, [], {
    resume: false,
    isFirstForAgent: true,
    includeRole: true,
  })
  assert.match(withRole, /<GROUP_ROLE for="codex">/)
  assert.match(withRole, /Adopt this role consistently in the group chat:\nSecurity reviewer/)
  assert.match(withRole, /<\/GROUP_ROLE>/)

  const withoutRole = groupPrompt(chat, 'codex', 0, [], {
    resume: true,
    isFirstForAgent: false,
    includeRole: false,
  })
  assert.doesNotMatch(withoutRole, /<GROUP_ROLE/)

  const blankRole = groupPrompt(chat, 'claude', 0, [], {
    resume: false,
    isFirstForAgent: true,
    includeRole: true,
  })
  assert.doesNotMatch(blankRole, /<GROUP_ROLE/)
})

test('groupPrompt supports discussion follow-up rounds and multi-stage resume deltas', () => {
  const chat = {
    id: randomUUID(),
    title: 'Discussion',
    kind: 'group',
    sessions: {
      codex: { id: 'session-codex-1', seenTurn: 0 },
    },
    turns: [
      {
        question: 'SQLite vs Postgres?',
        config: { ...defaults, active: activeAll },
        stages: [
          [
            reply('codex', 'Use SQLite for local apps'),
            reply('claude', 'Use Postgres for concurrency'),
            reply('agy', 'Failed reply', { error: 'boom' }),
          ],
          [reply('claude', 'Refined: SQLite is fine for single-user')],
        ],
      },
      {
        question: 'Final thoughts?',
        config: { ...defaults, active: activeAll },
        stages: [[reply('claude', 'Still prefer SQLite locally')]],
      },
    ],
  }

  const followUpResumed = groupPrompt(chat, 'codex', 0, [reply('agy', 'Earlier reply in discussion stage')], {
    resume: true,
    isFirstForAgent: false,
    stageIndex: 1,
  })
  assert.match(followUpResumed, /Discussion follow-up round\./)
  assert.match(followUpResumed, /Use Postgres for concurrency/)
  assert.match(followUpResumed, /Earlier reply in discussion stage/)
  assert.doesNotMatch(followUpResumed, /Use SQLite for local apps/)
  assert.doesNotMatch(followUpResumed, /Failed reply/)

  const followUpFresh = groupPrompt(chat, 'claude', 0, [], {
    resume: false,
    isFirstForAgent: true,
    stageIndex: 1,
  })
  assert.match(followUpFresh, /Discussion follow-up round\./)
  assert.match(followUpFresh, /Use SQLite for local apps/)
  assert.match(followUpFresh, /"own":true/)

  const nextTurnDelta = groupPrompt(chat, 'codex', 1, [], {
    resume: true,
    isFirstForAgent: false,
    stageIndex: 0,
  })
  assert.match(nextTurnDelta, /Use Postgres for concurrency/)
  assert.match(nextTurnDelta, /Refined: SQLite is fine for single-user/)
  assert.doesNotMatch(nextTurnDelta, /Use SQLite for local apps/)
})

test('groupMode, groupRoles, and pins schemas validate limits and fields', () => {
  assert.equal(groupModeSchema.parse('parallel'), 'parallel')
  assert.equal(groupModeSchema.parse('sequential'), 'sequential')
  assert.throws(() => groupModeSchema.parse('broadcast'))

  assert.deepEqual(groupRolesSchema.parse({ codex: '  Architect  ', claude: '' }), {
    codex: 'Architect',
    claude: '',
  })
  assert.throws(() => groupRolesSchema.parse({ codex: 'x'.repeat(MAX_ROLE_CHARS + 1) }))

  const pin = { key: '0:0:codex', turn: 0, author: 'codex', excerpt: 'Pinned note' }
  assert.deepEqual(pinnedMessageSchema.parse(pin), pin)
  assert.throws(() => pinnedMessageSchema.parse({ ...pin, excerpt: '   ' }))

  const validChat = {
    id: randomUUID(),
    title: 'Group',
    kind: 'group',
    groupMode: 'parallel',
    groupRoles: { codex: 'Reviewer' },
    rolesVersion: 2,
    pins: [pin],
    sessions: {
      codex: {
        id: 'session-codex-1',
        seenTurn: 0,
        rolesVersion: 2,
        attachmentDigest: 'a'.repeat(64),
      },
    },
    turns: [],
  }
  assert.equal(chatSchema.parse(validChat).groupMode, 'parallel')

  const tooManyPins = Array.from({ length: MAX_PINS + 1 }, (_, i) => ({
    key: `0:0:p${i}`,
    turn: 0,
    author: 'user',
    excerpt: `pin ${i}`,
  }))
  assert.throws(() => chatSchema.parse({ ...validChat, pins: tooManyPins }))
})
