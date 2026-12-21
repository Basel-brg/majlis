import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/main/storage.ts'
import { snapshotDatabase } from '../src/main/database.ts'
import { removeHistory, restoreMissing } from '../src/main/restore.ts'
import { defaults, updateGemini, models, customClaude } from '../src/main/catalog.ts'
import { decode } from '../src/main/events.ts'
const sample = () => ({
  id: randomUUID(),
  title: 'Test',
  turns: [
    {
      question: 'أي نموذج للمشروع؟',
      config: defaults,
      stages: [[{ id: 'agy', busy: false, start: 1, answer: 'Answer "one"' }]],
    },
  ],
})
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'majlis-db-'))
  const path = join(dir, 'council.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, path }
}
test('legacy snapshots migrate once, stale writes and short Arabic searches work', (t) => {
  const { dir, path } = setup(t)
  const db = new DatabaseSync(path)
  const chat = sample()
  db.exec('create table chats(id TEXT PRIMARY KEY,title TEXT,updated INTEGER,data TEXT)')
  db.prepare('insert into chats values(?,?,?,?)').run(chat.id, chat.title, 2, JSON.stringify(chat))
  db.close()
  for (let i = 0; i < 2; i++) {
    const s = openStore(path)
    assert.deepEqual(s.load(chat.id), chat)
    assert.equal(s.search('مشروع')[0].id, chat.id)
    assert.equal(s.search('أي').length, 1)
    assert.equal(s.search('"ONE"')[0].source, 'agy')
    s.db.close()
  }
  assert.equal(readdirSync(dir).filter((x) => x.includes('before-v1')).length, 1)
})
test('backup restore is additive, private deletion removes indexed replies, malformed records fail safely', (t) => {
  const { dir, path } = setup(t)
  const s = openStore(path)
  const chat = sample()
  s.storeChat(chat)
  const key = JSON.stringify({ chat: chat.id, turn: 0, stage: 0, id: 'agy' })
  s.db
    .prepare('insert into private_lines values(?,?,?)')
    .run(key, chat.id, JSON.stringify([{ question: 'hidden phrase', answer: 'Confidential', time: 1 }]))
  const backup = join(dir, 'backup.sqlite')
  snapshotDatabase(s.db, backup)
  assert.equal(restoreMissing(s.db, backup), 0)
  assert.equal(s.search('hidden')[0].private, true)
  removeHistory(s.db, chat.id, key)
  assert.equal(s.search('hidden').length, 0)
  removeHistory(s.db)
  assert.equal(s.list().length, 0)
  assert.equal(restoreMissing(s.db, backup), 1)
  assert.equal(s.search('hidden').length, 1)
  s.db.exec("update chats set data='{}'")
  assert.throws(() => s.load(chat.id))
  assert.deepEqual(s.search('hidden'), [])
  s.db.close()
})
test('invalid model and event data are not executed', () => {
  assert.equal(customClaude.safeParse('--flags').success, false)
  updateGemini('gemini-5-example-high\tExample\n--unsafe-high')
  assert.deepEqual(models.agy['gemini-5-example'], ['high'])
  for (const id of ['agy', 'claude', 'codex'])
    for (const input of ['null', 'oops', '{"event":"result","result":null}', '{"type":"result","result":4}'])
      assert.equal(decode(id, input), undefined)
})
test('renameChat preserves updated timestamp and togglePinChat sorts pinned chats first', (t) => {
  const { path } = setup(t)
  const s = openStore(path)
  const older = { ...sample(), title: 'Older chat' }
  const middle = { ...sample(), title: 'Middle chat' }
  const newer = { ...sample(), title: 'Newer chat' }
  s.db.prepare('INSERT INTO chats VALUES(?,?,?,?)').run(older.id, older.title, 100, JSON.stringify(older))
  s.db.prepare('INSERT INTO chats VALUES(?,?,?,?)').run(middle.id, middle.title, 200, JSON.stringify(middle))
  s.db.prepare('INSERT INTO chats VALUES(?,?,?,?)').run(newer.id, newer.title, 300, JSON.stringify(newer))

  assert.deepEqual(
    s.list().map((e) => e.id),
    [newer.id, middle.id, older.id],
  )

  s.renameChat(older.id, 'Renamed older')
  assert.equal(s.load(older.id).title, 'Renamed older')
  assert.equal(s.list().find((e) => e.id === older.id)?.updated, 100)
  assert.equal(s.list().find((e) => e.id === older.id)?.title, 'Renamed older')
  assert.deepEqual(
    s.list().map((e) => e.id),
    [newer.id, middle.id, older.id],
  )

  assert.equal(s.togglePinChat(older.id), true)
  assert.equal(s.load(older.id).pinned, true)
  assert.equal(s.list().find((e) => e.id === older.id)?.pinned, true)
  assert.equal(s.list().find((e) => e.id === older.id)?.updated, 100)
  assert.deepEqual(
    s.list().map((e) => e.id),
    [older.id, newer.id, middle.id],
  )

  assert.equal(s.togglePinChat(middle.id), true)
  assert.deepEqual(
    s.list().map((e) => e.id),
    [middle.id, older.id, newer.id],
  )

  assert.equal(s.togglePinChat(older.id), false)
  assert.equal(s.load(older.id).pinned, undefined)
  assert.equal(s.list().find((e) => e.id === older.id)?.pinned, undefined)
  assert.deepEqual(
    s.list().map((e) => e.id),
    [middle.id, newer.id, older.id],
  )

  assert.equal(s.togglePinChat(middle.id), false)
  assert.deepEqual(
    s.list().map((e) => e.id),
    [newer.id, middle.id, older.id],
  )

  assert.throws(() => s.renameChat(randomUUID(), 'Missing'))
  assert.throws(() => s.togglePinChat(randomUUID()))
  s.db.close()
})
