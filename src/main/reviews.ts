import { app, dialog, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import type { Review, Project } from '../types'
import { member, models } from './catalog'
import { good } from './council'
import { run } from './engine'
import { readJson, reviewSchema } from './schemas'
import type { Services } from './services'
import { runTests } from './checks'
import { git, inspect, snapshot, verify, baseFor, task, prepare, decide } from './project'
import { MAX_MESSAGE_CHARS } from '../limits.ts'
const selection = z.object({
  key: z.string().uuid(),
  paths: z.array(z.string().min(1).max(800)).min(1).max(40),
})
export const attachment = selection.extend({ digest: z.string().regex(/^[0-9a-f]{64}$/) })

export function reviews({ db, load, handle, busy, lock, jobs }: Services, win: BrowserWindow) {
  let project: Project | undefined
  const selected = (key: string) => {
    if (!project || key !== project.key) throw Error('أعد اختيار المجلد ومعاينة الملفات')
    return project
  }
  const storeReview = (r: Review) =>
    db.prepare('INSERT OR REPLACE INTO reviews VALUES(?,?,?,?)').run(r.key, r.chat, r.when, JSON.stringify(r))
  handle('testReview', async (arg) => {
    if (busy()) throw Error('انتظر اكتمال المجلس')
    const row = db.prepare('SELECT data FROM reviews WHERE id=?').get(z.string().uuid().parse(arg))
    if (!row) throw Error('المراجعة غير موجودة')
    const r: Review = readJson(reviewSchema, row.data)
    const ctl = new AbortController()
    lock(true)
    jobs.set(r.id, ctl)
    try {
      r.checks = await runTests(r, git, ctl.signal)
      storeReview(r)
      return r
    } finally {
      lock(false)
      jobs.delete(r.id)
    }
  })
  handle('pick', async () => {
    if (busy()) throw Error('انتظر اكتمال المجلس')
    const result = await dialog.showOpenDialog(win, {
      title: 'اختر مجلد المشروع',
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const p = await inspect(result.filePaths[0])
    project = p
    return p
  })
  handle('preview', async (arg) => {
    const a = selection.parse(arg)
    return snapshot(selected(a.key), a.paths)
  })
  handle('reviews', (arg) =>
    db
      .prepare('SELECT data FROM reviews WHERE chat=? ORDER BY created DESC')
      .all(z.string().uuid().parse(arg))
      .map((row) => readJson(reviewSchema, row.data)),
  )
  handle('execute', async (arg) => {
    if (busy()) throw Error('انتظر اكتمال المجلس')
    const a = attachment
      .extend({
        test: z.boolean().optional(),
        chat: z.string().uuid(),
        plan: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
        id: member,
        choice: z.object({ model: z.string(), effort: z.string() }),
        newPaths: z.array(z.string().min(1).max(800)).max(12),
      })
      .parse(arg)
    if (
      !Object.hasOwn(models[a.id], a.choice.model) ||
      !models[a.id][a.choice.model]?.includes(a.choice.effort)
    )
      throw Error('إعدادات الموديل غير صالحة')
    if (load(a.chat).temporary) throw Error('مجلس مؤقت')
    if (!load(a.chat).turns.some((t) => t.stages.flat().some(good))) throw Error('ناقش الخطة أولًا')
    const ctl = new AbortController()
    lock(true)
    jobs.set(a.id, ctl)
    try {
      const p = selected(a.key)
      const s = await verify(p, a.paths, a.digest)
      const base = await baseFor(s, a.newPaths)
      const result = await run(a.id, task(a.plan, s, a.newPaths), ctl.signal, () => {}, a.choice)
      ctl.signal.throwIfAborted()
      await verify(p, a.paths, a.digest)
      const r = await prepare(
        join(app.getPath('userData'), 'worktrees'),
        s,
        base,
        { plan: a.plan, id: a.id, choice: a.choice, chat: a.chat },
        a.newPaths,
        result.answer,
        ctl.signal,
      )
      storeReview(r)
      if (a.test) {
        r.checks = await runTests(r, git, ctl.signal)
        storeReview(r)
      }
      return r
    } finally {
      lock(false)
      jobs.delete(a.id)
    }
  })
  handle('decide', async (arg) => {
    if (busy()) throw Error('انتظر اكتمال المجلس')
    const a = z.object({ key: z.string().uuid(), accept: z.boolean() }).parse(arg)
    const row = db.prepare('SELECT data FROM reviews WHERE id=?').get(a.key)
    if (!row) throw Error('المراجعة غير موجودة')
    lock(true)
    try {
      const r = await decide(readJson(reviewSchema, row.data), a.accept)
      storeReview(r)
      return r
    } finally {
      lock(false)
    }
  })
  return selected
}
