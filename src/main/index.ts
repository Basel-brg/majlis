import { privacy } from './privacy'
import { mkdirSync } from 'node:fs'
import { realpath, writeFile } from 'node:fs/promises'
import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { discover, fetchUsage } from './engine'
import { ids, type Id, type Chat, type GroupRoles } from '../types'
import { configSchema, member, models } from './catalog'
import { session, lastOf } from './session'
import { history } from './history'
import { connections } from './connections'
import { reviews, attachment } from './reviews'
import { openStore } from './storage'
import { diagnose, initLog } from './diagnostics'
import { listLocalSkills, readSkillFile } from './skills'
import { createImageStore } from './images'
import {
  chatKindSchema,
  groupModeSchema,
  groupOrderSchema,
  groupRolesSchema,
  groupSkillSchema,
  imageMimeSchema,
  pinnedMessageSchema,
  quoteSchema,
  workspaceModeSchema,
} from './schemas'
import { specMarkdown } from './extra'
import { tr } from './locale.ts'
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_MESSAGE_CHARS,
  MAX_PINS,
  MAX_TITLE_CHARS,
} from '../limits.ts'
function normalizeRoles(roles?: GroupRoles): GroupRoles | undefined {
  if (!roles) return undefined
  const cleaned: GroupRoles = {}
  for (const id of ids) {
    const value = roles[id]?.trim()
    if (value) cleaned[id] = value
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined
}
function sameRoles(a?: GroupRoles, b?: GroupRoles): boolean {
  return ids.every((id) => (a?.[id]?.trim() ?? '') === (b?.[id]?.trim() ?? ''))
}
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
      renameChat,
      togglePinChat,
      search,
    } = openStore(join(dir, 'council.sqlite'))
    const imageStore = createImageStore(join(dir, 'images'))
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

    const council = session(
      jobs,
      (chat, running, save) => {
        if (closed) return
        if (save) storeChat(chat)
        win.webContents.send('state', { chat, running })
      },
      join(dir, 'group-cwd'),
    )
    const { start, stop, skip } = council
    function handle(channel: string, fn: (arg: unknown) => unknown) {
      ipcMain.handle(channel, async (e, arg) => {
        if (e.senderFrame !== win.webContents.mainFrame) throw Error('Invalid frame')
        if (locked && !['stop', 'list', 'reviews'].includes(channel))
          throw Error(tr('هناك عملية قيد التشغيل', 'An operation is already in progress'))
        try {
          if (
            [
              'init',
              'list',
              'pick',
              'decisions',
              'listSkills',
              'pickLooseFiles',
              'pickImages',
              'usage',
            ].includes(channel)
          )
            z.undefined().parse(arg)
          return await fn(arg)
        } catch (error) {
          diagnose(channel)
          if (error instanceof z.ZodError) throw Error(tr('مدخلات غير صالحة', 'Invalid input'))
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
    privacy(
      services,
      win,
      dir,
      () => {
        transient = undefined
      },
      async (chatId, imageIds) => {
        if (!chatId) {
          await imageStore.clearAll()
          return
        }
        if (imageIds && imageIds.length > 0) await imageStore.removeIds(imageIds)
      },
    )
    connections(services, win)
    history(services, win)
    const { selected, resolveSnapshot, currentRoot } = reviews(services, win)
    function selectedSafe(key: string) {
      try {
        return selected(key)
      } catch {
        return undefined
      }
    }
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
    handle('skip', (arg) => skip(member.optional().parse(arg)))
    handle('renameChat', (arg) => {
      const { id, title } = z
        .object({ id: z.string().uuid(), title: z.string().trim().min(1).max(MAX_TITLE_CHARS) })
        .parse(arg)
      renameChat(id, title)
    })
    handle('togglePinChat', (arg) => togglePinChat(z.string().uuid().parse(arg)))
    handle('resetSessions', (arg) => {
      if (council.current) throw Error(tr('انتظر اكتمال الردود', 'Wait for the active run to finish'))
      const id = z.string().uuid().parse(arg)
      const chat = load(id)
      chat.sessions = undefined
      storeChat(chat)
      win.webContents.send('state', { chat, running: false })
      return chat
    })
    handle('stageImage', (arg) => {
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(200),
          mime: imageMimeSchema,
          base64: z
            .string()
            .min(1)
            .max(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 256),
        })
        .parse(arg)
      return imageStore.stageBase64(parsed)
    })
    handle('stageImageFiles', (arg) => {
      const parsed = z.array(z.string().min(1).max(4096)).min(1).max(MAX_IMAGES_PER_MESSAGE).parse(arg)
      return imageStore.stageFiles(parsed)
    })
    handle('pickImages', async () => {
      const picked = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
      })
      if (picked.canceled || picked.filePaths.length === 0) return []
      return imageStore.stageFiles(picked.filePaths.slice(0, MAX_IMAGES_PER_MESSAGE))
    })
    handle('listSkills', () => listLocalSkills())
    handle('usage', () => fetchUsage())
    handle('loadSkill', async (arg) => {
      const requested = z.string().min(1).max(4096).optional().parse(arg)
      if (requested === undefined) {
        const picked = await dialog.showOpenDialog(win, {
          filters: [{ name: 'Skill', extensions: ['md'] }],
          properties: ['openFile'],
        })
        const filePath = picked.filePaths[0]
        if (picked.canceled || !filePath) return null
        return readSkillFile(filePath)
      }
      const target = await realpath(requested)
      const discovered = await listLocalSkills()
      const allowed = new Set<string>()
      for (const skill of discovered) {
        try {
          allowed.add(await realpath(skill.path))
        } catch {}
      }
      if (!allowed.has(target)) throw Error(tr('المهارة غير مسموح بها', 'Skill path is not allowed'))
      return readSkillFile(target)
    })
    handle('pin', (arg) => {
      if (council.current) throw Error(tr('انتظر اكتمال الردود', 'Wait for the active run to finish'))
      const { chatId, item } = z.object({ chatId: z.string().uuid(), item: pinnedMessageSchema }).parse(arg)
      const chat = load(chatId)
      if (chat.kind !== 'group')
        throw Error(tr('التثبيت متاح في وضع القروب فقط', 'Pinning is only available in Group mode'))
      const current = chat.pins ?? []
      if (current.some((p) => p.key === item.key)) {
        chat.pins = current.filter((p) => p.key !== item.key)
      } else {
        if (current.length >= MAX_PINS)
          throw Error(
            tr(`الحد الأقصى للرسائل المثبّتة هو ${MAX_PINS}`, `Maximum pinned messages is ${MAX_PINS}`),
          )
        chat.pins = [...current, item]
      }
      storeChat(chat)
      win.webContents.send('state', { chat, running: false })
      return chat.pins ?? []
    })
    handle('exportSpec', async (arg) => {
      const chatId = z.string().uuid().parse(arg)
      const root = currentRoot()
      const target = await dialog.showSaveDialog(win, {
        defaultPath: root ? join(root, 'SPEC.md') : 'SPEC.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
      if (target.canceled || !target.filePath) return false
      await writeFile(target.filePath, specMarkdown(load(chatId)), { mode: 0o600 })
      return true
    })
    handle('send', async (arg) => {
      if (council.current) throw Error('Busy')
      const { id, question, config, files, temporary, group } = z
        .object({
          id: z.union([z.literal(''), z.string().uuid()]),
          question: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
          config: configSchema,
          temporary: z.boolean().optional(),
          files: attachment.optional(),
          group: z
            .object({
              kind: chatKindSchema.optional(),
              groupOrder: groupOrderSchema.optional(),
              groupMode: groupModeSchema.optional(),
              groupRoles: groupRolesSchema.optional(),
              workspace: z.object({ key: z.string().uuid(), mode: workspaceModeSchema }).optional(),
              clearWorkspace: z.boolean().optional(),
              skill: groupSkillSchema.optional(),
              clearSkill: z.boolean().optional(),
              quote: quoteSchema.optional(),
              imageIds: z.array(z.string().uuid()).max(MAX_IMAGES_PER_MESSAGE).optional(),
            })
            .optional(),
        })
        .parse(arg)
      const snap = files ? await resolveSnapshot(files.key, files.paths, files.digest) : undefined
      const imageIds = group?.imageIds
      const resolvedImages = imageIds?.length ? await imageStore.resolve(imageIds) : []
      const initialRoles = group?.kind === 'group' ? normalizeRoles(group.groupRoles) : undefined
      const chat: Chat = id
        ? load(id)
        : {
            temporary,
            kind: group?.kind,
            groupOrder: group?.kind === 'group' ? group.groupOrder : undefined,
            groupMode: group?.kind === 'group' ? group.groupMode : undefined,
            groupRoles: initialRoles,
            rolesVersion: initialRoles ? 1 : undefined,
            skill: group?.kind === 'group' ? group.skill : undefined,
            skillVersion: group?.kind === 'group' && group.skill ? 1 : undefined,
            id: randomUUID(),
            title: question.slice(0, 90),
            turns: [],
          }
      if (id && chat.kind === 'group') {
        if (group?.groupOrder) chat.groupOrder = group.groupOrder
        if (group?.groupMode) chat.groupMode = group.groupMode
        if (group?.groupRoles !== undefined) {
          const nextRoles = normalizeRoles(group.groupRoles)
          if (!sameRoles(chat.groupRoles, nextRoles)) {
            const prevVersion = chat.rolesVersion ?? (chat.groupRoles ? 1 : 0)
            chat.groupRoles = nextRoles
            chat.rolesVersion = prevVersion + 1
          }
        }
        if (group?.clearSkill && chat.skill) {
          chat.skill = undefined
          chat.skillVersion = (chat.skillVersion ?? 1) + 1
        } else if (
          group?.skill &&
          (group.skill.name !== chat.skill?.name || group.skill.content !== chat.skill?.content)
        ) {
          const prevVersion = chat.skillVersion ?? (chat.skill ? 1 : 0)
          chat.skill = group.skill
          chat.skillVersion = prevVersion + 1
        }
      }
      if (group?.clearWorkspace) {
        chat.workspace = undefined
      } else if (group?.workspace) {
        const ws = group.workspace
        if (id && chat.workspace && chat.workspace.key === ws.key) {
          chat.workspace = { ...chat.workspace, mode: ws.mode }
        } else if (id && chat.workspace && !selectedSafe(ws.key)) {
          if (ws.key === chat.id && chat.workspace.root) {
            chat.workspace = { ...chat.workspace, mode: ws.mode }
          } else {
            selected(ws.key)
          }
        } else {
          const p = selected(ws.key)
          chat.workspace = { key: p.key, root: p.root, name: basename(p.root), mode: ws.mode }
        }
      }
      if (chat.kind === 'group' && group?.quote && group.quote.turn >= chat.turns.length)
        throw Error(tr('الرسالة المقتبسة غير موجودة', 'Quoted message does not exist'))
      chat.turns.push({
        question,
        config,
        stages: [],
        quote: chat.kind === 'group' ? group?.quote : undefined,
        images: resolvedImages.length > 0 ? resolvedImages.map((r) => r.meta) : undefined,
        attachment:
          files && snap
            ? {
                name: snap.root ? basename(snap.root) : tr('ملفات مرفقة', 'Attached files'),
                paths: files.paths,
                digest: files.digest,
              }
            : undefined,
      })
      const sessionImages =
        resolvedImages.length > 0
          ? resolvedImages.map((r) => ({
              path: r.path,
              mime: r.meta.mime,
              base64: r.base64,
              name: r.meta.name,
            }))
          : undefined
      const onDone =
        chat.temporary && imageIds?.length
          ? () => {
              void imageStore.removeIds(imageIds).catch(() => diagnose('images'))
            }
          : undefined
      start(chat, 'new', undefined, snap, sessionImages, onDone)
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
        throw Error(
          tr(
            'أعد معاينة الملفات نفسها لإعادة المحاولة أو النقاش',
            'Re-preview the same files to retry or debate',
          ),
        )
      start(
        chat,
        op,
        participant,
        withFiles && files ? await resolveSnapshot(files.key, files.paths, files.digest) : undefined,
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
        dialog.showMessageBox(win, {
          message: tr(
            'انتظر انتهاء العملية أو أوقف التنفيذ قبل الإغلاق',
            'Wait for the operation to finish or stop it before closing',
          ),
        })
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
    dialog.showErrorBox(
      'Majlis',
      tr(
        'تعذّر تشغيل المجلس. تحقق من قاعدة البيانات والنسخ الاحتياطية.',
        'Could not start Majlis. Check the database and backups.',
      ),
    )
    app.quit()
  })
