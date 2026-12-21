import { DatabaseSync } from 'node:sqlite'
import { chmodSync } from 'node:fs'
import { QueryBuilder } from 'drizzle-orm/sqlite-core'
import { desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { chats, prefs, migrate, transaction } from './database.ts'
import { readJson, chatSchema, chatKindSchema, sideSchema, location, decisionSchema } from './schemas.ts'
import { configSchema, defaults, member } from './catalog.ts'
import { diagnose } from './diagnostics.ts'
import type { Chat, Entry, Match } from '../types'
const query = new QueryBuilder()
const entry = z.object({
  id: z.string().uuid(),
  title: z.string(),
  updated: z.number(),
  pinned: z.boolean().optional(),
})
const listEntry = entry.extend({
  kind: chatKindSchema.nullable().optional(),
  pinned: z.union([z.boolean(), z.number()]).nullable().optional(),
})
const result = entry.extend({
  turn: z.number(),
  stage: z.number(),
  source: member.nullable(),
  kind: z.string(),
  decision: z.string().nullable(),
  snippet: z.string(),
})
export function openStore(path: string) {
  const db = new DatabaseSync(path)
  try {
    chmodSync(path, 0o600)
    db.exec('PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON')
    migrate(db, path)
  } catch (error) {
    db.close()
    throw error
  }
  const recent = query
    .select({
      id: chats.id,
      title: chats.title,
      updated: chats.updated,
      kind: sql<
        string | null
      >`CASE WHEN json_valid(${chats.data}) THEN json_extract(${chats.data}, '$.kind') ELSE NULL END`.as(
        'kind',
      ),
      pinned: sql<
        number | boolean | null
      >`CASE WHEN json_valid(${chats.data}) THEN json_extract(${chats.data}, '$.pinned') ELSE NULL END`.as(
        'pinned',
      ),
    })
    .from(chats)
    .orderBy(
      sql`CASE WHEN json_valid(${chats.data}) AND json_extract(${chats.data}, '$.pinned') = 1 THEN 1 ELSE 0 END DESC`,
      desc(chats.updated),
    )
    .toSQL()
  const list = (): Entry[] =>
    listEntry
      .array()
      .parse(db.prepare(recent.sql).all())
      .map(({ kind, pinned, ...rest }) => ({
        ...rest,
        ...(kind ? { kind } : {}),
        ...(pinned === 1 || pinned === true ? { pinned: true } : {}),
      }))
  const byId = query.select({ data: chats.data }).from(chats).where(eq(chats.id, '')).toSQL()
  function load(id: string): Chat {
    const chat = readJson(chatSchema, db.prepare(byId.sql).get(id)?.data)
    if (chat.id !== id) throw Error('Invalid chat')
    for (const turn of chat.turns)
      for (const reply of [...turn.stages.flat(), turn.judge]) {
        if (reply?.busy) {
          reply.busy = false
          reply.error = 'انقطع التشغيل قبل اكتمال الرد'
        }
      }
    return chat
  }
  function storeChat(chat: Chat) {
    chatSchema.parse(chat)
    db.prepare('INSERT OR REPLACE INTO chats VALUES(?,?,?,?)').run(
      chat.id,
      chat.title,
      Date.now(),
      JSON.stringify(chat),
    )
  }
  function renameChat(id: string, title: string): void {
    const row = db.prepare('SELECT updated FROM chats WHERE id=?').get(id)
    const chat = load(id)
    chat.title = title
    chatSchema.parse(chat)
    const updated = typeof row?.updated === 'number' ? row.updated : Date.now()
    db.prepare('INSERT OR REPLACE INTO chats VALUES(?,?,?,?)').run(
      chat.id,
      chat.title,
      updated,
      JSON.stringify(chat),
    )
  }
  function togglePinChat(id: string): boolean {
    const row = db.prepare('SELECT updated FROM chats WHERE id=?').get(id)
    const chat = load(id)
    const next = !chat.pinned
    if (next) chat.pinned = true
    else delete chat.pinned
    chatSchema.parse(chat)
    const updated = typeof row?.updated === 'number' ? row.updated : Date.now()
    db.prepare('INSERT OR REPLACE INTO chats VALUES(?,?,?,?)').run(
      chat.id,
      chat.title,
      updated,
      JSON.stringify(chat),
    )
    return next
  }
  const pref = query.select({ v: prefs.v }).from(prefs).where(eq(prefs.k, 'config')).toSQL()
  function settings() {
    const raw = db.prepare(pref.sql).get('config')?.v
    if (raw)
      try {
        return readJson(configSchema, raw)
      } catch {
        diagnose('configuration')
      }
    return defaults
  }
  function saveConfig(arg: unknown) {
    db.prepare("INSERT OR REPLACE INTO prefs VALUES('config',?)").run(JSON.stringify(configSchema.parse(arg)))
  }
  function index(id: string) {
    db.prepare('DELETE FROM docs WHERE chat=?').run(id)
    if (!db.prepare('SELECT 1 FROM chats WHERE id=?').get(id)) return
    const add = db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?)')
    const chat = load(id)
    chat.turns.forEach((turn, n) => {
      add.run(turn.question, id, n, 0, null, 'question', null)
      turn.stages.forEach((group, k) =>
        group.forEach((r) => add.run(r.answer, id, n, k, r.id, 'reply', null)),
      )
      const report = turn.report
      if (report)
        add.run(
          [
            report.summary,
            report.recommendation,
            report.objection,
            ...report.findings.flatMap((f) => [f.topic, ...f.refs.map((r) => r.stance)]),
          ].join(' · '),
          id,
          n,
          -1,
          null,
          'map',
          null,
        )
    })
    for (const row of db.prepare('SELECT k,data FROM private_lines WHERE chat=?').all(id)) {
      const loc = readJson(location, row.k)
      const lines = readJson(sideSchema, row.data)
      add.run(
        lines.map((l) => l.question + ' ' + l.answer).join('\n'),
        id,
        loc.turn,
        loc.stage,
        loc.id,
        'private',
        null,
      )
    }
    for (const row of db.prepare('SELECT data FROM decisions WHERE chat=?').all(id)) {
      const d = readJson(decisionSchema, row.data)
      add.run(
        [d.title, d.reason, d.objection, d.revisit, d.project].join(' '),
        id,
        d.turn,
        0,
        null,
        'decision',
        d.key,
      )
    }
  }
  function refresh() {
    for (const row of db.prepare('SELECT chat FROM dirty').all()) {
      const id = String(row.chat)
      try {
        transaction(db, () => {
          index(id)
          db.prepare('DELETE FROM dirty WHERE chat=?').run(id)
        })
      } catch {
        diagnose('searchIndex')
      }
    }
  }
  function search(q: string): Match[] {
    refresh()
    const long = Array.from(q).length >= 3
    const clause = long ? 'docs MATCH ?' : 'instr(lower(body),lower(?))>0'
    const rows = db
      .prepare(
        `SELECT id,title,updated,turn,stage,source,kind,decision,
 substr(body,max(1,instr(lower(body),lower(?))-22),78) AS snippet FROM docs JOIN chats ON chat=id
 WHERE ${clause} AND chat NOT IN (SELECT chat FROM dirty) ORDER BY kind='decision' DESC,updated DESC LIMIT 200`,
      )
      .all(q, long ? '"' + q.replaceAll('"', '""') + '"' : q)
    return result
      .array()
      .parse(rows)
      .map(({ source, decision, kind, ...rest }) => ({
        ...rest,
        source: source ?? undefined,
        decision: decision ?? undefined,
        private: kind === 'private',
      }))
  }
  refresh()
  return { db, list, load, storeChat, renameChat, togglePinChat, settings, saveConfig, search, refresh }
}
