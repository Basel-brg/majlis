import { decode } from './events.ts'
import { z } from 'zod'
import { limitMessage } from './errors.ts'
import { sessionIdSchema } from './schemas.ts'
import { tr } from './locale.ts'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Choice, Id, ImageMime, UsageMap, WorkspaceMode } from '../types'
import {
  DEFAULT_RUN_TIMEOUT_MS,
  STATUS_TIMEOUT_MS,
  MODELS_TIMEOUT_MS,
  VERSION_TIMEOUT_MS,
  DISCOVERY_CACHE_MS,
  STDERR_TAIL_CHARS,
} from '../limits.ts'
export type { Id } from '../types'
const home = homedir()
const dirs = [
  home + '/.npm-global/bin',
  home + '/.local/bin',
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
]
const env: NodeJS.ProcessEnv = {
  PATH: dirs.join(':'),
  HOME: home,
  LANG: 'en_US.UTF-8',
  TMPDIR: tmpdir(),
  USER: process.env.USER,
  SHELL: process.env.SHELL,
}
const overrides: Partial<Record<Id, string>> = {}
let timeout = DEFAULT_RUN_TIMEOUT_MS
export function setTimeoutSeconds(n: number) {
  timeout = n * 1000
}
export function setBinary(id: Id, path: string) {
  cache.delete(id)
  overrides[id] = path
}
export async function auth(id: Id) {
  cache.delete(id)
  const tool = await discover(id)
  let auth: 'yes' | 'no' | 'unknown' = 'unknown'
  if (tool.bin) {
    const flags = {
      codex: ['login', 'status'],
      claude: ['auth', 'status', '--json'],
      agy: ['usage', '--json'],
    }
    try {
      const { stdout, stderr } = await promisify(execFile)(tool.bin, flags[id], {
        env,
        timeout: STATUS_TIMEOUT_MS,
        cwd: tmpdir(),
      })
      const result = stdout + stderr
      if (id === 'claude')
        auth = z.object({ loggedIn: z.boolean() }).parse(JSON.parse(stdout)).loggedIn ? 'yes' : 'no'
      else if (id === 'codex') auth = /not logged in/i.test(result) ? 'no' : 'yes'
      else {
        const usage = z
          .object({ status: z.string(), response: z.string().optional() })
          .parse(JSON.parse(stdout))
        auth = /authentication required|not logged in|unauthenticated/i.test(usage.response ?? '')
          ? 'no'
          : /^(success|ok|completed)$/i.test(usage.status)
            ? 'yes'
            : 'unknown'
      }
    } catch (e) {
      if (
        /not logged in|login required|authentication required|sign in|loggedIn"\s*:\s*false|unauthenticated/i.test(
          e instanceof Error && 'stdout' in e && 'stderr' in e ? String(e.stdout) + String(e.stderr) : '',
        )
      )
        auth = 'no'
    }
  }
  return { ...tool, custom: !!overrides[id], auth }
}
const cache = new Map<Id, { expires: number; value: ReturnType<typeof findBinary> }>()
export function discover(id: Id) {
  const hit = cache.get(id)
  if (hit && hit.expires > Date.now()) return hit.value
  const value = findBinary(id)
  cache.set(id, { expires: Date.now() + DISCOVERY_CACHE_MS, value })
  return value
}
export async function availableGemini() {
  const { bin } = await discover('agy')
  if (!bin) return ''
  try {
    return (await promisify(execFile)(bin, ['models'], { env, timeout: MODELS_TIMEOUT_MS, cwd: tmpdir() }))
      .stdout
  } catch {
    return ''
  }
}
const USAGE_CACHE_MS = 60_000
const agyBucketSchema = z.object({
  window: z.string(),
  remaining_fraction: z.number().min(0).max(1),
  reset_time: z.string().optional(),
  description: z.string().optional(),
})
const agyUsageSchema = z.object({
  command: z
    .object({
      data: z
        .object({
          groups: z.array(
            z.object({
              name: z.string(),
              buckets: z.array(agyBucketSchema),
            }),
          ),
        })
        .optional(),
    })
    .optional(),
})
let usageCache: { expires: number; value: UsageMap } | undefined
export async function fetchUsage(): Promise<UsageMap> {
  if (usageCache && usageCache.expires > Date.now()) return usageCache.value
  const now = Date.now()
  const out: UsageMap = {
    codex: {
      available: false,
      note: tr(
        'أداة Codex CLI لا توفر أمرًا لقراءة نسبة الحصة المتبقية تلقائيًا (اكتب /status في الطرفية).',
        'Codex CLI does not expose a headless quota command (run /status in terminal).',
      ),
      updatedAt: now,
    },
    claude: {
      available: false,
      note: tr(
        'أداة Claude Code لا توفر أمرًا لقراءة نسبة الحصة المتبقية تلقائيًا (اكتب /usage في الطرفية).',
        'Claude Code does not expose a headless quota command (run /usage in terminal).',
      ),
      updatedAt: now,
    },
    agy: {
      available: false,
      note: tr('تعذّر قراءة حصة Gemini حاليًا.', 'Could not read Gemini quota right now.'),
      updatedAt: now,
    },
  }
  const { bin } = await discover('agy')
  if (bin) {
    try {
      const { stdout } = await promisify(execFile)(bin, ['usage', '--json'], {
        env,
        timeout: STATUS_TIMEOUT_MS,
        cwd: tmpdir(),
      })
      const parsed = agyUsageSchema.parse(JSON.parse(stdout))
      const groups = parsed.command?.data?.groups ?? []
      const geminiGroup = groups.find((g) => /gemini/i.test(g.name)) ?? groups[0]
      if (geminiGroup) {
        const b5h = geminiGroup.buckets.find((b) => b.window === '5h')
        const bWeek = geminiGroup.buckets.find((b) => b.window === 'weekly')
        if (b5h || bWeek) {
          out.agy = {
            available: true,
            fiveHour: b5h
              ? {
                  remainingPct: Math.round(b5h.remaining_fraction * 100),
                  resetAt: b5h.reset_time,
                  description: b5h.description,
                }
              : undefined,
            weekly: bWeek
              ? {
                  remainingPct: Math.round(bWeek.remaining_fraction * 100),
                  resetAt: bWeek.reset_time,
                  description: bWeek.description,
                }
              : undefined,
            updatedAt: now,
          }
        }
      }
    } catch {}
  }
  usageCache = { expires: now + USAGE_CACHE_MS, value: out }
  return out
}
async function findBinary(id: Id) {
  const custom = overrides[id]
  for (const bin of custom ? [custom] : dirs.map((dir) => join(dir, id))) {
    try {
      const { stdout } = await promisify(execFile)(bin, ['--version'], {
        env,
        timeout: VERSION_TIMEOUT_MS,
        cwd: tmpdir(),
      })
      const version = stdout.match(/\d+\.\d+\.\d+/)?.[0]
      if (version) return { id, version, bin }
    } catch {}
  }
  return { id, bin: '', version: '' }
}
const args = {
  codex: [
    'exec',
    '--ignore-user-config',
    '--disable',
    'shell_tool',
    '--disable',
    'unified_exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--json',
    '-',
  ],
  claude: [
    '-p',
    '--tools',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
  ],
  agy: [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--mode',
    'default',
    '--sandbox',
    '--disable-slash-commands',
  ],
}
export type RunImage = { path: string; mime: ImageMime; base64: string; name: string }
export type RunSession = {
  persist?: boolean
  resumeId?: string
  cwd?: string
  images?: RunImage[]
  agyImageDir?: string
  workspace?: { root: string; mode: WorkspaceMode }
}
const IMAGE_EXT: Record<ImageMime, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
}
const SESSION_MISSING_RE =
  /session.*not found|conversation.*not found|no conversation found|thread.*not found|invalid session|unknown session|could not find session/i
export function isSessionMissingError(error: string): boolean {
  return SESSION_MISSING_RE.test(error)
}
const codexResume = [
  'exec',
  'resume',
  '--all',
  '--ignore-user-config',
  '--disable',
  'shell_tool',
  '--disable',
  'unified_exec',
  '--skip-git-repo-check',
  '-c',
  'sandbox_mode="read-only"',
  '--json',
]
function stripFlagPairs(list: readonly string[], pairs: readonly (readonly [string, string])[]): string[] {
  const out: string[] = []
  for (let i = 0; i < list.length; i++) {
    const cur = list[i]
    const next = list[i + 1]
    if (cur !== undefined && next !== undefined && pairs.some(([f, v]) => f === cur && v === next)) {
      i++
      continue
    }
    if (cur !== undefined) out.push(cur)
  }
  return out
}
function replaceFlagPair(
  list: readonly string[],
  from: readonly [string, string],
  to: readonly string[],
): string[] {
  const out: string[] = []
  for (let i = 0; i < list.length; i++) {
    const cur = list[i]
    const next = list[i + 1]
    if (cur === from[0] && next === from[1]) {
      out.push(...to)
      i++
      continue
    }
    if (cur !== undefined) out.push(cur)
  }
  return out
}
export function argumentsFor(id: Id, { model, effort }: Choice, session?: RunSession) {
  const flags: string[] = []
  if (id === 'agy') flags.push('--model', model + '-' + effort)
  else {
    if (model !== 'auto') flags.push('--model', model)
    if (effort !== 'auto') {
      if (id === 'codex') flags.push('-c', 'model_reasoning_effort="' + effort + '"')
      else flags.push('--effort', effort)
    }
  }
  const ws = session?.workspace
  const hasImages = (session?.images?.length ?? 0) > 0
  const codexImages =
    hasImages && id === 'codex' ? (session?.images ?? []).flatMap((img) => ['-i', img.path]) : []
  const claudeInput = hasImages && id === 'claude' ? ['--input-format', 'stream-json'] : []
  const claudeBase = (base: readonly string[]) => {
    if (!ws) return [...base]
    return replaceFlagPair(
      base,
      ['--tools', ''],
      ws.mode === 'readwrite'
        ? ['--tools', 'Read,Glob,Grep,Edit,Write', '--permission-mode', 'acceptEdits']
        : ['--tools', 'Read,Glob,Grep'],
    )
  }
  const codexBase = (base: readonly string[], isResume: boolean) => {
    if (!ws) return [...base]
    const unlocked = stripFlagPairs(base, [
      ['--disable', 'shell_tool'],
      ['--disable', 'unified_exec'],
    ])
    if (ws.mode === 'readonly') return unlocked
    return isResume
      ? replaceFlagPair(
          unlocked,
          ['-c', 'sandbox_mode="read-only"'],
          ['-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"'],
        )
      : replaceFlagPair(unlocked, ['--sandbox', 'read-only'], ['--sandbox', 'workspace-write', '--full-auto'])
  }
  const agyBase =
    id === 'agy' && ws?.mode === 'readwrite'
      ? replaceFlagPair(args.agy, ['--mode', 'default'], ['--mode', 'accept-edits'])
      : args.agy
  const agyExtraFlags =
    id !== 'agy'
      ? []
      : ws
        ? [
            '--add-dir',
            ws.root,
            ...(session?.agyImageDir ? ['--add-dir', session.agyImageDir] : []),
            ...(ws.mode === 'readonly'
              ? [
                  '--settings',
                  JSON.stringify({
                    permissions: {
                      allow: [
                        `read_file(${ws.root})`,
                        'grep_search',
                        'find_by_name',
                        'list_dir',
                        ...(session?.agyImageDir ? [`read_file(${session.agyImageDir})`] : []),
                      ],
                    },
                  }),
                ]
              : session?.agyImageDir
                ? [
                    '--settings',
                    JSON.stringify({ permissions: { allow: [`read_file(${session.agyImageDir})`] } }),
                  ]
                : []),
          ]
        : session?.agyImageDir
          ? [
              '--add-dir',
              session.agyImageDir,
              '--settings',
              JSON.stringify({ permissions: { allow: [`read_file(${session.agyImageDir})`] } }),
            ]
          : []
  const resumeId = session?.resumeId !== undefined ? sessionIdSchema.parse(session.resumeId) : undefined
  if (resumeId !== undefined) {
    if (id === 'codex') return [...codexBase(codexResume, true), ...flags, ...codexImages, resumeId, '-']
    if (id === 'claude')
      return [
        ...claudeBase(args.claude.filter((a) => a !== '--no-session-persistence')),
        ...claudeInput,
        '--resume',
        resumeId,
        ...flags,
      ]
    return [...agyBase, ...agyExtraFlags, '--resume', resumeId, ...flags]
  }
  if (session?.persist) {
    if (id === 'codex')
      return [
        ...codexBase(
          args.codex.slice(0, -1).filter((a) => a !== '--ephemeral'),
          false,
        ),
        ...flags,
        ...codexImages,
        '-',
      ]
    if (id === 'claude')
      return [
        ...claudeBase(args.claude.filter((a) => a !== '--no-session-persistence')),
        ...claudeInput,
        ...flags,
      ]
    return [...agyBase, ...agyExtraFlags, ...flags]
  }
  if (id === 'codex') return [...codexBase(args.codex.slice(0, -1), false), ...flags, ...codexImages, '-']
  if (id === 'claude') return [...claudeBase(args.claude), ...claudeInput, ...flags]
  return [...agyBase, ...agyExtraFlags, ...flags]
}
export async function run(
  id: Id,
  question: string,
  signal: AbortSignal,
  update: (s: string) => void,
  choice: Choice = id === 'agy'
    ? { model: 'gemini-4-hydrogen', effort: 'medium' }
    : { model: 'auto', effort: 'auto' },
  session?: RunSession,
) {
  const { bin } = await discover(id)
  if (!bin) throw Error(tr('تعذّر العثور على الأداة', 'Could not find the CLI tool'))
  signal.throwIfAborted()
  const workspaceRoot = session?.workspace?.root
  const persistentCwd = session?.cwd
  const cwd = workspaceRoot ?? persistentCwd ?? (await mkdtemp(join(tmpdir(), 'majlis-')))
  if (!workspaceRoot && persistentCwd) await mkdir(persistentCwd, { recursive: true, mode: 0o700 })
  let agyImageDir: string | undefined
  const stagedAgyImages: { name: string; path: string }[] = []
  try {
    if (id === 'agy' && session?.images?.length) {
      agyImageDir = await mkdtemp(join(tmpdir(), 'majlis-agy-img-'))
      for (let i = 0; i < session.images.length; i++) {
        const img = session.images[i]
        if (!img) continue
        const dest = join(agyImageDir, `image-${i + 1}${IMAGE_EXT[img.mime]}`)
        await copyFile(img.path, dest)
        stagedAgyImages.push({ name: img.name, path: dest })
      }
    }
    const effectiveSession = agyImageDir ? { ...session, agyImageDir } : session
    const p = spawn(bin, argumentsFor(id, choice, effectiveSession), {
      cwd,
      env,
      detached: true,
      shell: false,
    })
    let answer = '',
      error = '',
      failed = false,
      tokens = 0,
      sessionId: string | undefined,
      timed = false
    const stop = () => {
      if (p.pid)
        try {
          process.kill(-p.pid, 'SIGKILL')
        } catch {}
    }
    const timer = setTimeout(() => {
      timed = true
      stop()
    }, timeout)
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    try {
      const exit = new Promise<number | null>((resolve, reject) => {
        p.once('error', reject)
        p.once('close', resolve)
      })
      p.stderr.on('data', (b) => (error = (error + b).slice(-STDERR_TAIL_CHARS)))
      p.stdin.on('error', () => {})
      const lines = createInterface({ input: p.stdout })
      lines.on('line', (line) => {
        const event = decode(id, line)
        if (!event) return
        const prev = answer
        if (event.sessionId !== undefined) sessionId = event.sessionId
        if (event.failure !== undefined) {
          failed = true
          error += event.failure
        }
        if (event.tokens !== undefined) tokens = event.tokens
        if (event.text !== undefined) answer = event.append ? answer + event.text : event.text
        if (answer && prev !== answer && !failed) update(answer)
      })
      const images = session?.images
      const payload =
        id === 'claude' && images?.length
          ? JSON.stringify({
              type: 'user',
              message: {
                role: 'user',
                content: [
                  ...images.map((img) => ({
                    type: 'image',
                    source: { type: 'base64', media_type: img.mime, data: img.base64 },
                  })),
                  { type: 'text', text: question },
                ],
              },
            }) + '\n'
          : id === 'agy'
            ? JSON.stringify({
                event: 'user',
                message: {
                  content: stagedAgyImages.length
                    ? question +
                      '\n\n[Attached images — exception to the no-tools rule: call read_file ONLY on these exact image file paths to inspect them, and do not call any other tools or read any other files:\n' +
                      stagedAgyImages.map((img) => `- ${img.name}: ${img.path}`).join('\n') +
                      '\n]'
                    : question,
                },
              }) + '\n'
            : question + '\n'
      p.stdin.end(payload)
      const code = await exit
      lines.close()
      if (signal.aborted) throw Error(tr('توقف الطلب', 'Request stopped'))
      if (timed) throw Error(tr('انتهت مهلة الرد', 'Reply timed out'))
      if (code !== 0 || failed || !answer) {
        const limited = limitMessage(id, error)
        if (limited) throw Error(limited)
        if (session?.resumeId !== undefined && isSessionMissingError(error)) throw Error('Session not found')
        if (/authenticat|login|log in|sign in|unauthorized|401/i.test(error))
          throw Error(tr('يلزم تسجيل الدخول من الطرفية', 'Sign in from the terminal first'))
        if (/model|effort|unsupported|reasoning/i.test(error))
          throw Error(
            tr(
              'تحقق من إتاحة الموديل ومستوى التفكير لحسابك',
              'Check that this model and effort level are available for your account',
            ),
          )
        throw Error(tr('تعذّر إكمال الرد (' + code + ')', 'Could not finish reply (' + code + ')'))
      }
      return { answer, tokens, sessionId }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  } finally {
    if (!workspaceRoot && !persistentCwd) await rm(cwd, { recursive: true, force: true })
    if (agyImageDir) await rm(agyImageDir, { recursive: true, force: true })
  }
}
