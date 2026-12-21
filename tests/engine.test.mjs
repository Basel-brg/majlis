import test from 'node:test'
import assert from 'node:assert/strict'
import { argumentsFor, isSessionMissingError } from '../src/main/engine.ts'
import { decode } from '../src/main/events.ts'

const autoChoice = { model: 'auto', effort: 'auto' }
const customChoice = { model: 'o4-mini', effort: 'high' }
const agyChoice = { model: 'gemini-4-hydrogen', effort: 'medium' }
const validId = 'sess_1234567890-abcd'

test('argumentsFor preserves stateless defaults for all CLIs', () => {
  const codex = argumentsFor('codex', autoChoice)
  assert.ok(codex.includes('--ephemeral'))
  assert.equal(codex[0], 'exec')
  assert.notEqual(codex[1], 'resume')
  assert.equal(codex.at(-1), '-')

  const claude = argumentsFor('claude', autoChoice)
  assert.ok(claude.includes('--no-session-persistence'))
  assert.ok(!claude.includes('--resume'))

  const agy = argumentsFor('agy', agyChoice)
  assert.ok(!agy.includes('--resume'))
  assert.deepEqual(agy.slice(-2), ['--model', 'gemini-4-hydrogen-medium'])
})

test('argumentsFor persistent first turn strips ephemeral/no-persistence flags', () => {
  const codex = argumentsFor('codex', customChoice, { persist: true })
  assert.ok(!codex.includes('--ephemeral'))
  assert.equal(codex[0], 'exec')
  assert.notEqual(codex[1], 'resume')
  assert.ok(codex.includes('--model'))
  assert.ok(codex.includes('o4-mini'))
  assert.ok(codex.includes('model_reasoning_effort="high"'))
  assert.equal(codex.at(-1), '-')

  const claude = argumentsFor('claude', { model: 'claude-sonnet', effort: 'low' }, { persist: true })
  assert.ok(!claude.includes('--no-session-persistence'))
  assert.ok(!claude.includes('--resume'))
  assert.deepEqual(claude.slice(-4), ['--model', 'claude-sonnet', '--effort', 'low'])

  const agy = argumentsFor('agy', agyChoice, { persist: true })
  assert.ok(!agy.includes('--resume'))
  assert.deepEqual(agy.slice(-2), ['--model', 'gemini-4-hydrogen-medium'])
})

test('argumentsFor resume mode builds expected flags for all CLIs', () => {
  assert.deepEqual(argumentsFor('codex', customChoice, { resumeId: validId }), [
    'exec',
    'resume',
    '--all',
    '--ignore-user-config',
    '--disable',
    'shell_tool',
    '--disable',
    'unified_exec',
    '--skip-git-repo-check',
    '-c',
    'sandbox_mode="read-only"',
    '--json',
    '--model',
    'o4-mini',
    '-c',
    'model_reasoning_effort="high"',
    validId,
    '-',
  ])

  const claude = argumentsFor('claude', autoChoice, { resumeId: validId })
  assert.ok(!claude.includes('--no-session-persistence'))
  assert.deepEqual(claude.slice(-2), ['--resume', validId])

  const agy = argumentsFor('agy', agyChoice, { resumeId: validId })
  assert.deepEqual(agy.slice(-4), ['--resume', validId, '--model', 'gemini-4-hydrogen-medium'])
})

test('argumentsFor rejects invalid resumeId values', () => {
  for (const bad of ['', 'short', '../etc/passwd', 'bad id with spaces', 'abc;rm -rf /', 'x'.repeat(129)]) {
    assert.throws(() => argumentsFor('codex', autoChoice, { resumeId: bad }))
    assert.throws(() => argumentsFor('claude', autoChoice, { resumeId: bad }))
    assert.throws(() => argumentsFor('agy', agyChoice, { resumeId: bad }))
  }
})

test('decode extracts valid session IDs for codex, claude, and agy', () => {
  assert.deepEqual(decode('codex', JSON.stringify({ type: 'thread.started', thread_id: validId })), {
    sessionId: validId,
  })
  assert.equal(decode('codex', JSON.stringify({ type: 'thread.started', thread_id: 'bad!' })), undefined)
  assert.equal(decode('codex', JSON.stringify({ type: 'unknown.event', foo: 'bar' })), undefined)

  assert.deepEqual(
    decode('claude', JSON.stringify({ type: 'system', subtype: 'init', session_id: validId })),
    { sessionId: validId },
  )
  assert.deepEqual(
    decode(
      'claude',
      JSON.stringify({ type: 'result', result: 'hello', session_id: validId, usage: { output_tokens: 12 } }),
    ),
    { text: 'hello', tokens: 12, sessionId: validId },
  )
  assert.deepEqual(
    decode('claude', JSON.stringify({ type: 'result', result: 'hello', session_id: 'bad!' })),
    { text: 'hello', tokens: undefined },
  )

  assert.deepEqual(decode('agy', JSON.stringify({ event: 'session_started', conversation_id: validId })), {
    sessionId: validId,
  })
  assert.deepEqual(decode('agy', JSON.stringify({ event: 'init', session_id: validId })), {
    sessionId: validId,
  })
  assert.deepEqual(
    decode(
      'agy',
      JSON.stringify({
        event: 'result',
        result: { status: 'SUCCESS', response: 'ok', conversation_id: validId, usage: { output_tokens: 5 } },
      }),
    ),
    { text: 'ok', tokens: 5, sessionId: validId },
  )
  assert.deepEqual(
    decode(
      'agy',
      JSON.stringify({
        event: 'result',
        session_id: validId,
        result: { status: 'ERROR', error: 'boom' },
      }),
    ),
    { failure: 'boom', sessionId: validId },
  )
  assert.equal(decode('agy', JSON.stringify({ event: 'mystery', conversation_id: validId })), undefined)
})

test('isSessionMissingError detects missing/expired session messages', () => {
  assert.equal(isSessionMissingError('Error: Session not found'), true)
  assert.equal(isSessionMissingError('No conversation found with session ID abc'), true)
  assert.equal(isSessionMissingError('conversation 123 not found'), true)
  assert.equal(isSessionMissingError('thread not found'), true)
  assert.equal(isSessionMissingError('invalid session id'), true)
  assert.equal(isSessionMissingError('Unknown session xyz'), true)
  assert.equal(isSessionMissingError('Could not find session abc'), true)
  assert.equal(isSessionMissingError('429 Too Many Requests'), false)
  assert.equal(isSessionMissingError('authentication required'), false)
  assert.equal(isSessionMissingError(''), false)
})

test('argumentsFor passes image flags for codex and claude on first turn and resume', () => {
  const images = [
    { path: '/tmp/one.png', mime: 'image/png', base64: 'AAAA', name: 'one.png' },
    { path: '/tmp/two.jpg', mime: 'image/jpeg', base64: 'BBBB', name: 'two.jpg' },
  ]

  const codexFirst = argumentsFor('codex', customChoice, { images })
  assert.deepEqual(codexFirst.slice(-5), ['-i', '/tmp/one.png', '-i', '/tmp/two.jpg', '-'])

  const codexPersist = argumentsFor('codex', customChoice, { persist: true, images })
  assert.ok(!codexPersist.includes('--ephemeral'))
  assert.deepEqual(codexPersist.slice(-5), ['-i', '/tmp/one.png', '-i', '/tmp/two.jpg', '-'])

  const codexResume = argumentsFor('codex', customChoice, { resumeId: validId, images })
  assert.deepEqual(codexResume.slice(-6), ['-i', '/tmp/one.png', '-i', '/tmp/two.jpg', validId, '-'])

  const claudeFirst = argumentsFor('claude', autoChoice, { images })
  assert.deepEqual(claudeFirst.slice(-2), ['--input-format', 'stream-json'])

  const claudePersist = argumentsFor('claude', autoChoice, { persist: true, images })
  assert.ok(!claudePersist.includes('--no-session-persistence'))
  assert.deepEqual(claudePersist.slice(-2), ['--input-format', 'stream-json'])

  const claudeResume = argumentsFor('claude', autoChoice, { resumeId: validId, images })
  assert.ok(!claudeResume.includes('--no-session-persistence'))
  assert.deepEqual(claudeResume.slice(-4), ['--input-format', 'stream-json', '--resume', validId])

  const agy = argumentsFor('agy', agyChoice, { images })
  assert.deepEqual(agy, argumentsFor('agy', agyChoice))

  const agyWithDir = argumentsFor('agy', agyChoice, {
    images,
    agyImageDir: '/tmp/majlis-agy-img-test',
  })
  assert.ok(agyWithDir.includes('--add-dir'))
  assert.ok(agyWithDir.includes('/tmp/majlis-agy-img-test'))
  assert.ok(agyWithDir.includes('--settings'))
  assert.ok(agyWithDir.some((a) => a.includes('read_file(/tmp/majlis-agy-img-test)')))
})
