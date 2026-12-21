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

test('argumentsFor configures workspace readonly and readwrite modes across all CLIs', () => {
  const root = '/tmp/proj'
  const imgDir = '/tmp/majlis-agy-img-ws'
  const ro = { root, mode: 'readonly' }
  const rw = { root, mode: 'readwrite' }

  // Codex: exec (stateless & persist) and resume
  const codexRo = argumentsFor('codex', customChoice, { workspace: ro })
  assert.ok(!codexRo.includes('shell_tool'))
  assert.ok(!codexRo.includes('unified_exec'))
  assert.ok(!codexRo.includes('--disable'))
  assert.ok(codexRo.includes('--sandbox'))
  assert.equal(codexRo[codexRo.indexOf('--sandbox') + 1], 'read-only')
  assert.ok(!codexRo.includes('--full-auto'))
  assert.equal(codexRo.at(-1), '-')

  const codexRw = argumentsFor('codex', customChoice, { persist: true, workspace: rw })
  assert.ok(!codexRw.includes('--ephemeral'))
  assert.ok(!codexRw.includes('--disable'))
  assert.ok(!codexRw.includes('shell_tool'))
  assert.ok(!codexRw.includes('unified_exec'))
  assert.equal(codexRw[codexRw.indexOf('--sandbox') + 1], 'workspace-write')
  assert.ok(codexRw.includes('--full-auto'))
  assert.equal(codexRw.at(-1), '-')

  const codexResumeRo = argumentsFor('codex', customChoice, { resumeId: validId, workspace: ro })
  assert.ok(!codexResumeRo.includes('--disable'))
  assert.ok(codexResumeRo.includes('sandbox_mode="read-only"'))
  assert.ok(!codexResumeRo.includes('approval_policy="never"'))
  assert.deepEqual(codexResumeRo.slice(-2), [validId, '-'])

  const codexResumeRw = argumentsFor('codex', customChoice, { resumeId: validId, workspace: rw })
  assert.ok(!codexResumeRw.includes('--disable'))
  assert.ok(!codexResumeRw.includes('sandbox_mode="read-only"'))
  assert.ok(codexResumeRw.includes('sandbox_mode="workspace-write"'))
  assert.ok(codexResumeRw.includes('approval_policy="never"'))
  assert.deepEqual(codexResumeRw.slice(-2), [validId, '-'])

  // Claude: first and resume
  const claudeRo = argumentsFor('claude', autoChoice, { workspace: ro })
  assert.equal(claudeRo[claudeRo.indexOf('--tools') + 1], 'Read,Glob,Grep')
  assert.ok(!claudeRo.includes('--permission-mode'))
  assert.ok(claudeRo.includes('--no-session-persistence'))

  const claudeResumeRo = argumentsFor('claude', autoChoice, { resumeId: validId, workspace: ro })
  assert.equal(claudeResumeRo[claudeResumeRo.indexOf('--tools') + 1], 'Read,Glob,Grep')
  assert.ok(!claudeResumeRo.includes('--no-session-persistence'))
  assert.deepEqual(claudeResumeRo.slice(-2), ['--resume', validId])

  const claudeRw = argumentsFor('claude', autoChoice, { persist: true, workspace: rw })
  assert.equal(claudeRw[claudeRw.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write')
  assert.equal(claudeRw[claudeRw.indexOf('--permission-mode') + 1], 'acceptEdits')
  assert.ok(!claudeRw.includes('--no-session-persistence'))

  const claudeResumeRw = argumentsFor('claude', autoChoice, { resumeId: validId, workspace: rw })
  assert.equal(claudeResumeRw[claudeResumeRw.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write')
  assert.equal(claudeResumeRw[claudeResumeRw.indexOf('--permission-mode') + 1], 'acceptEdits')
  assert.deepEqual(claudeResumeRw.slice(-2), ['--resume', validId])

  // Agy: first and resume, with and without agyImageDir
  const agyRo = argumentsFor('agy', agyChoice, { workspace: ro })
  assert.equal(agyRo[agyRo.indexOf('--mode') + 1], 'default')
  assert.ok(agyRo.includes('--sandbox'))
  assert.equal(agyRo[agyRo.indexOf('--add-dir') + 1], root)
  assert.deepEqual(JSON.parse(agyRo[agyRo.indexOf('--settings') + 1]), {
    permissions: { allow: [`read_file(${root})`, 'grep_search', 'find_by_name', 'list_dir'] },
  })

  const agyResumeRoImg = argumentsFor('agy', agyChoice, {
    resumeId: validId,
    workspace: ro,
    agyImageDir: imgDir,
  })
  assert.equal(agyResumeRoImg[agyResumeRoImg.indexOf('--mode') + 1], 'default')
  const roDirs = agyResumeRoImg.flatMap((v, i, arr) => (v === '--add-dir' ? [arr[i + 1]] : []))
  assert.deepEqual(roDirs, [root, imgDir])
  assert.deepEqual(JSON.parse(agyResumeRoImg[agyResumeRoImg.indexOf('--settings') + 1]), {
    permissions: {
      allow: [`read_file(${root})`, 'grep_search', 'find_by_name', 'list_dir', `read_file(${imgDir})`],
    },
  })
  assert.deepEqual(agyResumeRoImg.slice(-4), ['--resume', validId, '--model', 'gemini-4-hydrogen-medium'])

  const agyRw = argumentsFor('agy', agyChoice, { workspace: rw })
  assert.equal(agyRw[agyRw.indexOf('--mode') + 1], 'accept-edits')
  assert.ok(agyRw.includes('--sandbox'))
  assert.equal(agyRw[agyRw.indexOf('--add-dir') + 1], root)
  assert.ok(!agyRw.includes('--settings'))

  const agyResumeRwImg = argumentsFor('agy', agyChoice, {
    resumeId: validId,
    workspace: rw,
    agyImageDir: imgDir,
  })
  assert.equal(agyResumeRwImg[agyResumeRwImg.indexOf('--mode') + 1], 'accept-edits')
  assert.ok(agyResumeRwImg.includes('--sandbox'))
  const rwDirs = agyResumeRwImg.flatMap((v, i, arr) => (v === '--add-dir' ? [arr[i + 1]] : []))
  assert.deepEqual(rwDirs, [root, imgDir])
  assert.deepEqual(JSON.parse(agyResumeRwImg[agyResumeRwImg.indexOf('--settings') + 1]), {
    permissions: { allow: [`read_file(${imgDir})`] },
  })
  assert.deepEqual(agyResumeRwImg.slice(-4), ['--resume', validId, '--model', 'gemini-4-hydrogen-medium'])
})
