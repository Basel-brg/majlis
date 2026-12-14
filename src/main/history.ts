import { dialog, type BrowserWindow } from 'electron'
import { writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Decision, Side } from '../types'
import { run } from './engine'
import { target, privatePrompt, transcript, decisionMarkdown } from './extra'
import { good } from './council'
import { readJson, sideSchema, decisionSchema, location } from './schemas'
import type { Services } from './services'
import { MAX_MESSAGE_CHARS, MAX_SIDE_CHARS } from '../limits.ts'
export function history({ db, load, handle, busy, lock, jobs }: Services, win: BrowserWindow) {
  handle('side', async (arg) => {
    const { loc, question } = z
      .object({ loc: location, question: z.string().trim().min(1).max(MAX_MESSAGE_CHARS).optional() })
      .parse(arg)
    const chat = load(loc.chat)
    if (chat.temporary) throw Error('مجلس مؤقت')
    const { turn } = target(chat, loc)
    const key = JSON.stringify(loc)
    const rows: Side[] = readJson(
      sideSchema,
      String(db.prepare('SELECT data FROM private_lines WHERE k=?').get(key)?.data ?? '[]'),
    )
    if (question) {
      if (busy()) throw Error('انتظر اكتمال المجلس')
      const ctl = new AbortController()
      lock(true)
      jobs.set(loc.id, ctl)
      try {
        const { answer } = await run(
          loc.id,
          privatePrompt(chat, loc, rows, question),
          ctl.signal,
          () => {},
          turn.config.choices[loc.id],
        )
        rows.push({ question, answer, time: Date.now() })
        db.prepare('INSERT OR REPLACE INTO private_lines VALUES(?,?,?)').run(
          key,
          loc.chat,
          JSON.stringify(rows),
        )
      } finally {
        lock(false)
        jobs.delete(loc.id)
      }
    }
    return rows
  })
  const decisions = (): Decision[] =>
    db
      .prepare('SELECT data FROM decisions ORDER BY saved DESC')
      .all()
      .map((row) => readJson(decisionSchema, row.data))
  handle('decisions', decisions)
  handle('record', (arg) => {
    const str = z.string().max(MAX_SIDE_CHARS)
    const d: Decision = z
      .object({
        key: z.string(),
        title: z.string().trim().min(1).max(300),
        reason: str,
        objection: str,
        revisit: str,
        links: z.boolean(),
        project: str,
        chat: z.string().uuid(),
        turn: z.number().int().nonnegative(),
        time: z.number(),
      })
      .parse(arg)
    const chat = load(d.chat)
    if (chat.temporary) throw Error('مجلس مؤقت')
    const t = chat.turns[d.turn]
    if (!t) throw Error('الرسالة غير موجودة')
    d.key = randomUUID()
    d.time = Date.now()
    if (d.links)
      d.references = t.stages.flatMap((s, n) =>
        s.filter(good).map((r) => '### ' + r.id + ' · ' + n + '\n' + r.answer),
      )
    db.prepare('INSERT INTO decisions VALUES(?,?,?,?)').run(d.key, d.chat, d.time, JSON.stringify(d))
    return d
  })
  handle('export', async (arg) => {
    const { chat, decision } = z
      .object({ chat: z.string().uuid(), decision: z.string().uuid().optional() })
      .parse(arg)
    const d = decision ? decisions().find((d) => d.key === decision && d.chat === chat) : undefined
    if (decision && !d) return false
    const result = await dialog.showSaveDialog(win, {
      defaultPath: d ? 'decision.md' : 'council.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (result.canceled || !result.filePath) return false
    await writeFile(result.filePath, d ? decisionMarkdown(d) : transcript(load(chat)), { mode: 0o600 })
    return true
  })
}
