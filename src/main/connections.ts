import { app, dialog, shell, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { z } from 'zod'
import { ids } from '../types'
import { member, addClaude, customClaude, updateGemini } from './catalog'
import { availableGemini, setBinary, setTimeoutSeconds, discover, auth } from './engine'
import type { Services } from './services'
import { LOGIN_SCRIPT_TTL_MS } from '../limits.ts'
import { setLanguage } from './locale.ts'
export function connections({ db, handle }: Services, win: BrowserWindow) {
  const prefSchema = z.object({
    language: z.enum(['ar', 'en']),
    theme: z.enum(['system', 'light', 'dark']),
    timeout: z.number().int().min(30).max(1800),
    autoTest: z.boolean(),
  })
  const get = (key: string) => String(db.prepare('SELECT v FROM prefs WHERE k=?').get(key)?.v ?? '')
  const put = (k: string, v: string) => db.prepare('INSERT OR REPLACE INTO prefs VALUES (?,?)').run(k, v)
  const fallback = { language: 'ar', theme: 'dark', timeout: 300, autoTest: false } as const
  let prefs: z.infer<typeof prefSchema> = fallback
  try {
    prefs = prefSchema.parse(JSON.parse(get('ui') || 'null') ?? fallback)
  } catch {
    /* retain inaccessible preferences */
  }
  for (const id of ids) setBinary(id, get('bin-' + id))
  setTimeoutSeconds(prefs.timeout)
  setLanguage(prefs.language)
  // A damaged saved list must not stop the app from starting: fall back to none.
  const readModels = () => {
    try {
      return z
        .array(customClaude)
        .max(60)
        .parse(JSON.parse(get('claudeModels') || '[]'))
    } catch {
      return []
    }
  }
  for (const model of readModels()) addClaude(model)
  handle('addClaude', (arg) => {
    const model = customClaude.parse(arg)
    const next = z
      .array(customClaude)
      .max(60)
      .parse([...new Set([...readModels(), model])])
    put('claudeModels', JSON.stringify(next))
    addClaude(model)
  })
  handle('refreshModels', async (arg) => {
    z.undefined().parse(arg)
    updateGemini(await availableGemini())
  })
  void availableGemini().then(updateGemini)
  handle('prefs', (arg) => {
    if (arg !== undefined) {
      prefs = prefSchema.parse(arg)
      put('ui', JSON.stringify(prefs))
      setTimeoutSeconds(prefs.timeout)
      setLanguage(prefs.language)
    }
    return prefs
  })
  handle('connection', async (arg) => {
    const { id, action } = z
      .object({ id: member, action: z.enum(['pick', 'reset', 'login', 'install']).optional() })
      .parse(arg)
    if (action === 'pick') {
      const result = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'showHiddenFiles', 'noResolveAliases'],
        title: 'Select ' + id,
      })
      if (!result.canceled) {
        const p = result.filePaths[0]
        if (!p || basename(p) !== id) throw Error('اختر الملف التنفيذي ' + id)
        setBinary(id, p)
        if (!(await discover(id)).bin) {
          setBinary(id, get('bin-' + id))
          throw Error('تعذّر تشغيل الأداة')
        }
        put('bin-' + id, p)
      }
    }
    if (action === 'reset') {
      put('bin-' + id, '')
      setBinary(id, '')
    }
    if (action === 'install')
      await shell.openExternal(
        {
          codex: 'https://developers.openai.com/codex/cli/',
          claude: 'https://code.claude.com/docs/en/quickstart',
          agy: 'https://antigravity.google/docs/cli/getting-started',
        }[id],
      )
    if (action === 'login') {
      const { bin } = await discover(id)
      if (!bin) throw Error('الأداة غير مثبتة')
      const dir = await mkdtemp(join(app.getPath('temp'), 'majlis-login-'))
      const file = join(dir, 'login.command')
      const line = "'" + bin.replaceAll("'", "'\\''") + "' " + (id === 'claude' ? 'auth login' : 'login')
      await writeFile(
        file,
        '#!/bin/zsh\ncd "$HOME"\nexport PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"\nexec ' + line + '\n',
        { mode: 0o700 },
      )
      await promisify(execFile)('/usr/bin/open', ['-a', 'Terminal', file])
      setTimeout(() => void rm(dir, { recursive: true, force: true }), LOGIN_SCRIPT_TTL_MS).unref()
    }
    return auth(id)
  })
}
