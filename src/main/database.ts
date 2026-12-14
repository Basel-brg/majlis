import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync } from 'node:fs'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
export const chats = sqliteTable('chats', {
  id: text().primaryKey(),
  title: text().notNull(),
  updated: integer().notNull(),
  data: text().notNull(),
})
export const prefs = sqliteTable('prefs', { k: text().primaryKey(), v: text().notNull() })
export const reviews = sqliteTable('reviews', {
  id: text().primaryKey(),
  chat: text().notNull(),
  created: integer().notNull(),
  data: text().notNull(),
})
export const decisions = sqliteTable('decisions', {
  k: text().primaryKey(),
  chat: text().notNull(),
  saved: integer().notNull(),
  data: text().notNull(),
})
export const privateLines = sqliteTable('private_lines', {
  k: text().primaryKey(),
  chat: text().notNull(),
  data: text().notNull(),
})
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
export function snapshotDatabase(db: DatabaseSync, destination: string) {
  if (existsSync(destination)) throw Error('اختر اسمًا جديدًا للنسخة')
  db.prepare('VACUUM INTO ?').run(destination)
  chmodSync(destination, 0o600)
  const copy = new DatabaseSync(destination, { readOnly: true })
  try {
    if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Backup failed')
  } finally {
    copy.close()
  }
}
export function migrate(db: DatabaseSync, path: string) {
  const version = Number(db.prepare('pragma user_version').get()?.user_version)
  if (version > 1) throw Error('Newer database')
  if (version === 1) return
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='chats'").get())
    snapshotDatabase(db, path + '.before-v1-' + Date.now() + '.sqlite')
  transaction(db, () => {
    db.exec(`CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,title TEXT,updated INTEGER,data TEXT);
 CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,chat TEXT,created INTEGER,data TEXT);
 CREATE TABLE IF NOT EXISTS private_lines(k TEXT PRIMARY KEY,chat TEXT,data TEXT);
 CREATE TABLE IF NOT EXISTS decisions(k TEXT PRIMARY KEY,chat TEXT,saved INTEGER,data TEXT);
 CREATE INDEX IF NOT EXISTS reviews_by_chat ON reviews(chat,created);
 CREATE INDEX IF NOT EXISTS decisions_by_chat ON decisions(chat);
 CREATE INDEX IF NOT EXISTS private_by_chat ON private_lines(chat);
 CREATE INDEX IF NOT EXISTS recent ON chats(updated DESC);
 CREATE TABLE dirty(chat TEXT PRIMARY KEY);
 INSERT INTO dirty SELECT id FROM chats;
 CREATE VIRTUAL TABLE docs USING fts5(body,chat UNINDEXED,turn UNINDEXED,stage UNINDEXED,source UNINDEXED,kind UNINDEXED,decision UNINDEXED,tokenize='trigram');
 PRAGMA user_version=1;`)
    // Keep the index in sync even if an older build writes to this database.
    for (const table of ['chats', 'private_lines', 'decisions']) {
      const col = table === 'chats' ? 'id' : 'chat'
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        const ref = op === 'DELETE' ? 'old' : 'new'
        db.exec(
          `CREATE TRIGGER dirty_${table}_${op} AFTER ${op} ON ${table} BEGIN INSERT OR IGNORE INTO dirty VALUES(${ref}.${col}); END`,
        )
      }
    }
  })
}
