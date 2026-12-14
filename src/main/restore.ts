import { DatabaseSync } from 'node:sqlite'
import { transaction } from './database.ts'
import { readJson, chatSchema, location, sideSchema, decisionSchema, reviewSchema } from './schemas.ts'
export function restoreMissing(db: DatabaseSync, path: string) {
  const source = new DatabaseSync(path, { readOnly: true })
  try {
    source.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    if (source.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw Error('نسخة غير صالحة')
    return transaction(db, () => {
      let count = 0
      for (const row of source.prepare('SELECT id,updated,data FROM chats').all()) {
        if (db.prepare('SELECT 1 FROM chats WHERE id=?').get(String(row.id))) continue
        const chat = readJson(chatSchema, row.data)
        if (chat.id !== row.id || typeof row.updated !== 'number') throw Error('نسخة غير صالحة')
        db.prepare('INSERT INTO chats VALUES(?,?,?,?)').run(
          chat.id,
          chat.title,
          row.updated,
          JSON.stringify(chat),
        )
        for (const line of source.prepare('SELECT k,data FROM private_lines WHERE chat=?').all(chat.id)) {
          const loc = readJson(location, line.k)
          if (loc.chat !== chat.id) throw Error('نسخة غير صالحة')
          db.prepare('INSERT INTO private_lines VALUES(?,?,?)').run(
            JSON.stringify(loc),
            chat.id,
            JSON.stringify(readJson(sideSchema, line.data)),
          )
        }
        for (const row of source.prepare('SELECT data FROM decisions WHERE chat=?').all(chat.id)) {
          const d = readJson(decisionSchema, row.data)
          if (d.chat !== chat.id) throw Error('نسخة غير صالحة')
          db.prepare('INSERT INTO decisions VALUES(?,?,?,?)').run(d.key, d.chat, d.time, JSON.stringify(d))
        }
        count++
      }
      return count
    })
  } finally {
    source.close()
  }
}
export function removeHistory(db: DatabaseSync, id?: string, sideKey?: string) {
  transaction(db, () => {
    const ids = id
      ? [id]
      : db
          .prepare('SELECT id FROM chats')
          .all()
          .map((row) => String(row.id))
    for (const chat of ids) {
      db.prepare('DELETE FROM docs WHERE chat=?').run(chat)
      if (sideKey) {
        db.prepare('DELETE FROM private_lines WHERE chat=? AND k=?').run(chat, sideKey)
        continue
      }
      for (const row of db.prepare('SELECT data FROM reviews WHERE chat=?').all(chat)) {
        const review = readJson(reviewSchema, row.data)
        if (review.state === 'pending' || review.retained)
          throw Error('توجد مراجعة معلّقة أو نسخة عمل محفوظة. لن نحذف سجلها.')
      }
      for (const table of ['private_lines', 'decisions', 'reviews'])
        db.prepare('DELETE FROM ' + table + ' WHERE chat=?').run(chat)
      db.prepare('DELETE FROM chats WHERE id=?').run(chat)
      db.prepare('DELETE FROM dirty WHERE chat=?').run(chat)
    }
  })
}
