import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, symlink, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  git,
  inspect,
  snapshot,
  looseSnapshot,
  baseFor,
  prepare,
  decide,
  verify,
  edits,
} from '../src/main/project.ts'
import { MAX_ATTACHMENT_FILE_BYTES, MAX_ATTACHMENT_TOTAL_BYTES } from '../src/limits.ts'
async function sample(t) {
  const temp = await mkdtemp(join(tmpdir(), 'majlis-fixture-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'repo one')
  await mkdir(root)
  await git(root, ['init', '-b', 'main'])
  await writeFile(join(root, 'hello.txt'), 'hello\n')
  await git(root, ['add', 'hello.txt'])
  await git(root, ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'test'])
  const p = await inspect(root)
  const snap = await snapshot(p, ['hello.txt'])
  const paths = ['sub/test.txt']
  const generate = async () =>
    prepare(
      join(temp, 'reviews'),
      snap,
      await baseFor(snap, paths),
      { id: 'codex', choice: { model: 'auto', effort: 'auto' }, chat: 'x', plan: 'test' },
      paths,
      JSON.stringify({
        note: 'ok',
        edits: [
          { path: 'hello.txt', before: 'hello', after: 'مرحبا' },
          { path: paths[0], before: '', after: 'ok\n' },
        ],
      }),
      new AbortController().signal,
    )
  return { root, p, snap, generate }
}
test('preview excludes hidden paths, credentials and symlinks, detects changed text', async (t) => {
  const { root, p, snap } = await sample(t)
  for (const x of ['.env', 'id_rsa', 'secret.pem', 'credentials.json'])
    await writeFile(join(root, x), 'protected')
  await symlink('hello.txt', join(root, 'link'))
  assert.deepEqual((await inspect(root)).files, ['hello.txt'])
  await writeFile(join(root, 'hello.txt'), 'changed')
  await assert.rejects(verify(p, ['hello.txt'], snap.digest))
  await assert.rejects(snapshot(p, ['../hello.txt']))
  await assert.rejects(baseFor(snap, []))
  for (const path of ['../bad', '/tmp/invalid', '.git/config', 'hello2', 'a/../../b']) {
    assert.throws(() =>
      edits(snap, [], JSON.stringify({ edits: [{ path, before: '', after: 'no' }], note: 'ok' })),
    )
  }
})
test('isolated staged review and approval, no changes to branch, index or HEAD', async (t) => {
  const { root, generate } = await sample(t)
  const r = await generate()
  assert.equal(await readFile(join(root, 'hello.txt'), 'utf8'), 'hello\n')
  assert.equal(await readFile(join(r.worktree, 'hello.txt'), 'utf8'), 'مرحبا\n')
  assert.match(r.patch, /\+مرحبا/)
  assert.equal((await decide(r, true)).state, 'accepted')
  assert.equal(await readFile(join(root, 'hello.txt'), 'utf8'), 'مرحبا\n')
  assert.equal(await readFile(join(root, 'sub/test.txt'), 'utf8'), 'ok\n')
  assert.equal(await git(root, ['diff', '--cached']), '')
  assert.equal((await git(root, ['rev-parse', 'HEAD'])).trim(), r.base)
  assert.doesNotMatch(await git(root, ['worktree', 'list']), /reviews/)
})
test('dirty original and tampered patch blocked, rejection leaves original intact', async (t) => {
  const { root, generate } = await sample(t)
  const r = await generate()
  await assert.rejects(decide({ ...r, patch: r.patch + 'x' }, true))
  await writeFile(join(root, 'hello.txt'), 'user edits')
  await assert.rejects(decide(r, true))
  assert.equal((await decide(r, false)).state, 'rejected')
  assert.equal(await readFile(join(root, 'hello.txt'), 'utf8'), 'user edits')
})
test('approving after branch switch is blocked even on the same commit', async (t) => {
  const { root, generate } = await sample(t)
  const r = await generate()
  await git(root, ['switch', '-c', 'other'])
  await assert.rejects(decide(r, true))
  assert.equal(await readFile(join(root, 'hello.txt'), 'utf8'), 'hello\n')
})
test('unrelated local work in review tree survives rejection', async (t) => {
  const { generate } = await sample(t)
  const r = await generate()
  await writeFile(join(r.worktree, 'mine.txt'), 'keep')
  await assert.rejects(decide(r, true))
  assert.equal((await decide(r, false)).retained, true)
  assert.equal(await readFile(join(r.worktree, 'mine.txt'), 'utf8'), 'keep')
})
test(
  'isolated checks see reviewed code but cannot read the original repo or write outside',
  { skip: process.platform !== 'darwin' || !process.env.MAJLIS_CHECK_SANDBOX },
  async (t) => {
    const { runTests } = await import('../src/main/checks.ts')
    const { root, generate } = await sample(t)
    await writeFile(
      join(root, 'case.test.js'),
      `const fs=require('node:fs'),assert=require('node:assert/strict')
assert.equal(fs.readFileSync('hello.txt','utf8').trim(),'مرحبا')
assert.throws(()=>fs.readFileSync(${JSON.stringify(join(root, 'hello.txt'))}))
assert.throws(()=>fs.writeFileSync(${JSON.stringify(join(root, 'escape'))},'x'))
console.log('checked')`,
    )
    await git(root, ['add', 'case.test.js'])
    await git(root, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'case'])
    const r = await generate()
    const c = await runTests(r, git, new AbortController().signal)
    assert.equal(c.status, 'pass', JSON.stringify(c))
    assert.match(c.log, /checked/)
  },
)
test('looseSnapshot reads UTF-8 files, deduplicates basenames, and enforces security and size limits', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'majlis-loose-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const dirA = join(temp, 'a')
  const dirB = join(temp, 'b')
  const dirC = join(temp, 'c')
  await Promise.all([mkdir(dirA), mkdir(dirB), mkdir(dirC)])
  const f1 = join(dirA, 'note.txt')
  const f2 = join(dirB, 'note.txt')
  const f3 = join(dirC, 'note.txt')
  const m1 = join(dirA, 'Makefile')
  const m2 = join(dirB, 'Makefile')
  await writeFile(f1, 'first note')
  await writeFile(f2, 'second note')
  await writeFile(f3, 'third note')
  await writeFile(m1, 'all:')
  await writeFile(m2, 'test:')

  const snap = await looseSnapshot([f1, f2, f3, m1, m2])
  assert.equal(snap.root, '')
  assert.match(snap.key, /^[0-9a-f-]{36}$/)
  assert.match(snap.digest, /^[0-9a-f]{64}$/)
  assert.deepEqual(
    snap.files.map((f) => f.path),
    ['note.txt', 'note (2).txt', 'note (3).txt', 'Makefile', 'Makefile (2)'],
  )
  assert.equal(snap.bytes, Buffer.byteLength('first notesecond notethird noteall:test:'))

  // Symlink, directory, hidden, protected name, protected ext, secret content rejected
  const link = join(temp, 'link.txt')
  await symlink(f1, link)
  await assert.rejects(looseSnapshot([link]))
  await assert.rejects(looseSnapshot([dirA]))

  const hidden = join(temp, '.hidden.txt')
  await writeFile(hidden, 'hidden')
  await assert.rejects(looseSnapshot([hidden]))

  const cred = join(temp, 'credentials.txt')
  await writeFile(cred, 'safe text')
  await assert.rejects(looseSnapshot([cred]))

  const secretPdf = join(temp, 'secret.pdf')
  await writeFile(secretPdf, 'not a real pdf')
  await assert.rejects(looseSnapshot([secretPdf]))

  const img = join(temp, 'photo.png')
  await writeFile(img, 'png bytes')
  await assert.rejects(looseSnapshot([img]))

  const leaked = join(temp, 'config.txt')
  await writeFile(leaked, 'token sk-abcdefghijklmnopqrstuvwxyz123456')
  await assert.rejects(looseSnapshot([leaked]))

  // Per-file limit (4 MB)
  const tooBig = join(temp, 'big.txt')
  await writeFile(tooBig, 'a'.repeat(MAX_ATTACHMENT_FILE_BYTES + 1))
  await assert.rejects(looseSnapshot([tooBig]), /4 (ميجابايت|MB)/)

  // Total limit (8 MB) across multiple valid files
  const chunkSize = Math.floor(MAX_ATTACHMENT_TOTAL_BYTES / 2) - 1024
  const c1 = join(temp, 'c1.txt')
  const c2 = join(temp, 'c2.txt')
  const c3 = join(temp, 'c3.txt')
  await writeFile(c1, 'x'.repeat(chunkSize))
  await writeFile(c2, 'y'.repeat(chunkSize))
  await writeFile(c3, 'z'.repeat(10_000))
  const okTwo = await looseSnapshot([c1, c2])
  assert.equal(okTwo.bytes, chunkSize * 2)
  await assert.rejects(looseSnapshot([c1, c2, c3]), /8 (ميجابايت|MB)/)
})
test(
  'looseSnapshot extracts text from rtf documents on macOS',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const temp = await mkdtemp(join(tmpdir(), 'majlis-doc-'))
    t.after(() => rm(temp, { recursive: true, force: true }))
    const rtf = join(temp, 'brief.rtf')
    await writeFile(rtf, '{\\rtf1\\ansi Hello from RTF}')
    const snap = await looseSnapshot([rtf])
    assert.equal(snap.files[0]?.path, 'brief.rtf')
    assert.match(snap.files[0]?.text ?? '', /Hello from RTF/)
  },
)
