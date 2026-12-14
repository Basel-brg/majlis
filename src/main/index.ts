import { privacy } from './privacy'
import { mkdirSync } from 'node:fs'
import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { discover } from './engine'
import { ids, type Id, type Chat } from '../types'
import { configSchema, member, models } from './catalog'
import { verify } from './project'
import { session, lastOf } from './session'
import { history } from './history'
import { connections } from './connections'
import { reviews, attachment } from './reviews'
import { openStore } from './storage'
import { diagnose, initLog } from './diagnostics'
import { MAX_MESSAGE_CHARS } from '../limits.ts'
if (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) {
  const dir = join(app.getPath('appData'), 'majlis-mac')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  app.setPath('userData', dir)
}
app
  .whenReady()
  .then(() => {
    const dir = app.getPath('userData')
    initLog(dir)
    const {
      db,
      list,
      load: readChat,
      settings,
      saveConfig,
      storeChat: persist,
      search,
    } = openStore(join(dir, 'council.sqlite'))
    let transient: Chat | undefined
    const load = (id: string): Chat => (transient?.id === id ? structuredClone(transient) : readChat(id))
    function storeChat(chat: Chat) {
      if (chat.temporary) transient = chat
      else persist(chat)
    }
    let locked = false,
      closed = false
    const win = new BrowserWindow({
      width: 1390,
      height: 875,
      minWidth: 990,
      minHeight: 700,
      titleBarStyle: 'hiddenInset',
      backgroundColor: '#151719',
      webPreferences: {
        preload: join(__dirname, '../preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    const jobs = new Map<Id, AbortController>()

    const council = session(jobs, (chat, running, save) => {
      if (closed) return
      if (save) storeChat(chat)
      win.webContents.send('state', { chat, running })
    })
    const { start, stop } = council
    function handle(channel: string, fn: (arg: unknown) => unknown) {
      ipcMain.handle(channel, async (e, arg) => {
        if (e.senderFrame !== win.webContents.mainFrame) throw Error('Invalid frame')
        if (locked && !['stop', 'list', 'reviews'].includes(channel)) throw Error('هناك عملية قيد التشغيل')
        try {
          if (['init', 'list', 'pick', 'decisions'].includes(channel)) z.undefined().parse(arg)
          return await fn(arg)
        } catch (error) {
          diagnose(channel)
          if (error instanceof z.ZodError) throw Error('مدخلات غير صالحة')
          throw error
        }
      })
    }

    const services = {
      db,
      load,
      handle,
      jobs,
      busy: () => !!council.current,
      lock: (value: boolean) => {
        locked = value
      },
    }
    privacy(services, win, dir, () => {
      transient = undefined
    })
    connections(services, win)
    history(services, win)
    const selected = reviews(services, win)
    handle('search', (arg) => search(z.string().trim().min(1).max(300).parse(arg)))
    handle('init', async () => ({
      tools: await Promise.all(ids.map(async (id) => ({ id, version: (await discover(id)).version }))),
      config: settings(),
      models,
      list: list(),
      current: council.current ? { chat: council.current, running: true } : undefined,
    }))
    handle('list', list)
    handle('load', (arg) => load(z.string().uuid().parse(arg)))
    handle('configure', (arg) => {
      saveConfig(arg)
    })
    handle('stop', (arg) => stop(member.optional().parse(arg)))
    handle('send', async (arg) => {
      if (council.current) throw Error('Busy')
      const { id, question, config, files, temporary } = z
        .object({
          id: z.union([z.literal(''), z.string().uuid()]),
          question: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
          config: configSchema,
          temporary: z.boolean().optional(),
          files: attachment.optional(),
        })
        .parse(arg)
      const snap = files ? await verify(selected(files.key), files.paths, files.digest) : undefined
      const chat: Chat = id
        ? load(id)
        : { temporary, id: randomUUID(), title: question.slice(0, 90), turns: [] }
      chat.turns.push({
        question,
        config,
        stages: [],
        attachment:
          files && snap ? { name: basename(snap.root), paths: files.paths, digest: files.digest } : undefined,
      })
      start(chat, 'new', undefined, snap)
    })
    handle('action', async (arg) => {
      const { op, id, participant, files } = z
        .object({
          op: z.enum(['summary', 'debate', 'retry']),
          id: z.string().uuid(),
          participant: member.optional(),
          files: attachment.optional(),
        })
        .parse(arg)
      const chat = load(id),
        t = lastOf(chat.turns)
      if (op === 'debate' && t.stages.length >= 3) throw Error('Round limit')
      const withFiles = t.attachment && op !== 'summary'
      if (withFiles && files?.digest !== t.attachment?.digest)
        throw Error('أعد معاينة الملفات نفسها لإعادة المحاولة أو النقاش')
      start(
        chat,
        op,
        participant,
        withFiles && files ? await verify(selected(files.key), files.paths, files.digest) : undefined,
      )
    })
    win.on('close', (e) => {
      if (!locked && council.current) {
        const arabic =
          db
            .prepare("SELECT json_extract(v,'$.language') AS lang FROM prefs WHERE k='ui' AND json_valid(v)")
            .get()?.lang !== 'en'
        const choice = dialog.showMessageBoxSync(win, {
          type: 'question',
          buttons: arabic ? ['متابعة المجلس', 'إيقاف وإغلاق'] : ['Keep running', 'Stop and close'],
          defaultId: 0,
          cancelId: 0,
          message: arabic
            ? 'المجلس يعمل الآن. هل تريد إيقاف الردود وإغلاق التطبيق؟'
            : 'Stop the active council and close Majlis?',
        })
        if (choice !== 1) {
          e.preventDefault()
          return
        }
        stop()
        storeChat(council.current)
      }
      if (locked) {
        e.preventDefault()
        dialog.showMessageBox(win, { message: 'انتظر انتهاء العملية أو أوقف التنفيذ قبل الإغلاق' })
      }
    })
    win.once('closed', () => {
      closed = true
      stop()
      db.close()
      app.quit()
    })
    win.loadFile(join(__dirname, '../renderer/index.html'))
  })
  .catch(() => {
    diagnose('startup')
    dialog.showErrorBox('Majlis', 'تعذّر تشغيل المجلس. تحقق من قاعدة البيانات والنسخ الاحتياطية.')
    app.quit()
  })
