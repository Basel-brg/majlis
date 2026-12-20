import { z } from 'zod'
import { spawn } from 'node:child_process'
import { lstat, mkdtemp, rm, realpath, access, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Checks, Review } from '../types'
import { CHECKS_TIMEOUT_MS, CHECK_LOG_CHARS, SAVED_CHECK_LOG_CHARS } from '../limits.ts'
import { tr } from './locale.ts'
type Git = (dir: string, argv: string[]) => Promise<string>
const exists = async (p: string) =>
  access(p).then(
    () => true,
    () => false,
  )
export function testResult(
  command: string,
  code: number | null,
  log: string,
  timed = false,
  aborted = false,
): Checks {
  const result = (status: Checks['status'], reason?: Checks['reason']): Checks => ({
    command,
    status,
    reason,
    log: log.slice(-SAVED_CHECK_LOG_CHARS),
  })
  if (aborted) return result('skipped', 'cancelled')
  if (timed) return result('skipped', 'timeout')
  if (/Ran 0 tests\b|[#ℹ] tests 0\b|No tests (?:found|collected)|no tests ran/i.test(log))
    return result('skipped', 'empty')
  if (code === 0) return result('pass')
  if (/AssertionError|ERR_ASSERTION|expect\(.+\)\.|^FAIL: test_/im.test(log)) return result('failed')
  if (
    /Cannot find (?:module|package) ['"](?![./])|ModuleNotFoundError: No module named|(?:sh: |: )\S+: (?:command )?not found|command not found: |npm error code ENOTCACHED/i.test(
      log,
    )
  )
    return result('skipped', 'dependencies')
  if (
    /operation not permitted|sandbox-exec:|permission denied|network is unreachable/i.test(log) ||
    code === null
  )
    return result('skipped', 'environment')
  return result('failed')
}
const manifest = z.object({ scripts: z.object({ test: z.string().optional() }).optional() })
export async function runTests(r: Review, git: Git, signal: AbortSignal): Promise<Checks> {
  let command = ''
  const skip = (log: string): Checks => ({ status: 'skipped', log, command })
  if (r.state !== 'pending' || process.platform !== 'darwin' || !(await exists('/usr/bin/sandbox-exec')))
    return skip(
      tr(
        'يلزم Worktree قيد المراجعة وعزل macOS',
        'A pending review worktree and macOS sandboxing are required',
      ),
    )
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'majlis-tests-')))
  try {
    const tree = r.worktree
    if (
      (await git(tree, ['status', '--porcelain'])) ||
      (await git(tree, [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--full-index',
        '--no-color',
        r.base,
        'HEAD',
      ])) !== r.patch
    )
      return skip(tr('تغيّرت ملفات المراجعة', 'Review files changed'))
    const files = (await git(tree, ['ls-files', '-z'])).split('\0')
    if (files.some((x) => x.startsWith('.env') || /(^|\/)\.env($|\.)/.test(x)))
      return skip(tr('يوجد ملف بيئة متتبع في المشروع', 'Tracked environment file found in project'))
    await git(tree, ['checkout-index', '--all', '--prefix=' + temp + '/'])
    for (const path of ['package.json', 'node_modules'])
      if ((await lstat(join(temp, path)).catch(() => undefined))?.isSymbolicLink())
        return skip(tr('رابط رمزي غير مدعوم', 'Unsupported symlink'))
    let argv: [string, ...string[]]
    if (
      files.includes('package.json') &&
      manifest.parse(JSON.parse(await readFile(join(temp, 'package.json'), 'utf8'))).scripts?.test
    ) {
      argv = ['npm', '--offline', '--ignore-scripts', 'test']
    } else if (files.some((x) => /(^|\/)(test_.+|.+_test)\.py$/.test(x))) {
      argv = [
        'python3',
        '-m',
        'unittest',
        'discover',
        ...(files.some((x) => x.startsWith('tests/')) ? ['-s', 'tests'] : []),
      ]
    } else if (files.some((x) => /\.test\.[cm]?js$/.test(x))) argv = ['node', '--test']
    else
      return {
        ...skip(
          tr('لم يتم العثور على اختبارات Node أو Python مدعومة', 'No supported Node or Python tests found'),
        ),
        reason: 'empty',
      }
    command = argv.join(' ')
    const path = ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin']
    const bins = await Promise.all(
      path.map(async (p) => ((await exists(join(p, argv[0]))) ? join(p, argv[0]) : '')),
    )
    const bin = bins.find(Boolean)
    if (!bin) return skip(tr('أداة الاختبار غير مثبّتة', 'Test runner is not installed'))
    const profile = `(version 1)
(deny default)
(import "system.sb")
(allow file-map-executable file-read-metadata)
(allow process-fork process-exec sysctl-read mach-lookup)
(allow file-read* (subpath "/usr") (subpath "/bin") (subpath "/System") (subpath "/opt/homebrew") (subpath "/Library/Developer") (subpath "/private/etc") (subpath "/dev") (subpath "/Library/Apple"))
(allow file-read* file-write* (subpath (param "TEST_ROOT")) (literal "/dev/null"))
(deny network*)`
    signal.throwIfAborted()
    return await new Promise<Checks>((resolve) => {
      const proc = spawn(
        '/usr/bin/sandbox-exec',
        ['-D', 'TEST_ROOT=' + temp, '-p', profile, bin, ...argv.slice(1)],
        {
          cwd: temp,
          env: {
            HOME: temp,
            TMPDIR: temp,
            PATH: path.join(':'),
            CI: '1',
            LANG: 'en_US.UTF-8',
            npm_config_cache: join(temp, '.cache'),
          },
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      let log = '',
        timed = false
      const append = (buf: Buffer) => {
        log = (log + buf).slice(-CHECK_LOG_CHARS)
      }
      proc.stdout.on('data', append)
      proc.stderr.on('data', append)
      const kill = () => {
        if (proc.pid)
          try {
            process.kill(-proc.pid, 'SIGKILL')
          } catch {}
      }
      const timer = setTimeout(() => {
        timed = true
        kill()
      }, CHECKS_TIMEOUT_MS)
      signal.addEventListener('abort', kill, { once: true })
      const finish = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', kill)
      }
      proc.once('error', () => {
        finish()
        resolve(skip(tr('تعذّر تشغيل الاختبارات المعزولة', 'Could not run sandboxed tests')))
      })
      proc.once('close', (code) => {
        finish()
        kill()
        resolve(testResult(command, code, log, timed, signal.aborted))
      })
    })
  } catch {
    return skip(tr('تعذّر تجهيز نسخة الاختبار', 'Could not prepare test copy'))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
