import type { DatabaseSync } from 'node:sqlite'
import type { Chat, Id } from '../types'
export type Services = {
  db: DatabaseSync
  handle: (channel: string, fn: (arg: unknown) => unknown) => void
  load: (id: string) => Chat
  busy: () => boolean
  lock: (value: boolean) => void
  jobs: Map<Id, AbortController>
}
