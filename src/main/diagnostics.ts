import { appendFileSync, statSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { Id } from '../types'
import { LOG_ROTATE_BYTES } from '../limits.ts'
let path = ''
export function initLog(dir: string) {
  path = join(dir, 'diagnostics.log')
}
// Only internal operation names and provider IDs. Never serialize exceptions or payloads.
export function diagnose(operation: string, provider?: Id) {
  if (!path || !/^[a-zA-Z]{1,32}$/.test(operation)) return
  try {
    if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) > LOG_ROTATE_BYTES)
      renameSync(path, path + '.old')
    appendFileSync(path, JSON.stringify({ time: new Date().toISOString(), operation, provider }) + '\n', {
      mode: 0o600,
    })
  } catch {
    /* Logging must not block recovery. */
  }
}
