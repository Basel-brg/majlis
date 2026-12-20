import { dialog, shell, type BrowserWindow } from 'electron'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { location } from './schemas'
import { snapshotDatabase } from './database'
import { removeHistory, restoreMissing } from './restore'
import type { Services } from './services'
export function privacy(
  { db, handle, busy, lock }: Services,
  win: BrowserWindow,
  dir: string,
  forget: () => void,
) {
  const confirm = (message: string, action: string) =>
    dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['إلغاء / Cancel', action],
      defaultId: 0,
      cancelId: 0,
      message,
    }) === 1
  handle('privacy', async (arg) => {
    if (busy()) throw Error('انتظر اكتمال المجلس')
    const request = z
      .discriminatedUnion('op', [
        z.object({ op: z.literal('side'), loc: location }),
        z.object({ op: z.literal('chat'), id: z.string().uuid() }),
        z.object({ op: z.enum(['clear', 'backup', 'restore', 'logs', 'forget']) }),
      ])
      .parse(arg)
    lock(true)
    try {
      switch (request.op) {
        case 'forget':
          forget()
          return true
        case 'logs':
          shell.showItemInFolder(join(dir, 'diagnostics.log'))
          return true
        case 'backup': {
          const result = await dialog.showSaveDialog(win, {
            title: 'نسخة خاصة غير مشفّرة / Private unencrypted backup',
            defaultPath: 'Majlis-' + Date.now() + '.sqlite',
          })
          if (!result.filePath || result.canceled) return false
          snapshotDatabase(db, result.filePath)
          return true
        }
        case 'restore': {
          const result = await dialog.showOpenDialog(win, {
            properties: ['openFile'],
            filters: [{ name: 'Majlis', extensions: ['sqlite'] }],
          })
          const path = result.filePaths[0]
          if (
            !path ||
            !confirm(
              'استيراد المحادثات المفقودة ومتابعاتها وقراراتها فقط من نسخة موثوقة؟ لن تُستبدل المحادثات الحالية.\nImport missing chats, follow-ups and decisions only from a trusted backup? Existing chats stay unchanged.',
              'استيراد / Import',
            )
          )
            return false
          return restoreMissing(db, path)
        }
        case 'side': {
          if (!confirm('حذف المتابعة الخاصة لهذا الرد؟\nDelete this private follow-up?', 'حذف / Delete'))
            return false
          removeHistory(db, request.loc.chat, JSON.stringify(request.loc))
          return true
        }
        case 'clear':
        case 'chat': {
          if (
            !confirm(
              request.op === 'clear'
                ? 'حذف كل المحادثات والمتابعات والقرارات والمراجعات المحلية؟\nDelete ALL local chats, follow-ups, decisions and reviews?'
                : 'حذف المحادثة ومتابعاتها وقراراتها ومراجعاتها؟\nDelete this chat and related follow-ups, decisions and reviews?',
              'حذف / Delete',
            )
          )
            return false
          removeHistory(db, request.op === 'chat' ? request.id : undefined)
          await rm(request.op === 'chat' ? join(dir, 'group-cwd', request.id) : join(dir, 'group-cwd'), {
            recursive: true,
            force: true,
          })
          if (request.op === 'clear') forget()
          return true
        }
      }
    } finally {
      lock(false)
    }
  })
}
