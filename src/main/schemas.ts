import { z } from 'zod'
import { storedConfig, member, choice } from './catalog.ts'
import { reportSchema } from './council.ts'
const str = z.string(),
  time = z.number().nonnegative(),
  uuid = z.string().uuid()
const reply = z
  .object({
    id: member,
    answer: str,
    error: str.optional(),
    tokens: time.optional(),
    elapsed: time.optional(),
    start: time,
    busy: z.boolean(),
  })
  .passthrough()
const turn = z
  .object({
    question: str,
    config: storedConfig,
    stages: z.array(z.array(reply)),
    attachment: z.object({ name: str, paths: z.array(str), digest: str }).optional(),
    judge: reply.optional(),
    report: reportSchema.optional(),
    raw: str.optional(),
    notice: str.optional(),
  })
  .passthrough()
export const chatSchema = z
  .object({ temporary: z.literal(false).optional(), id: uuid, title: str, turns: z.array(turn) })
  .passthrough()
export const location = z.object({ chat: uuid, turn: time.int(), stage: time.int().max(2), id: member })
export const sideSchema = z.array(z.object({ question: str, answer: str, time }))
export const decisionSchema = z.object({
  key: uuid,
  chat: uuid,
  turn: time.int(),
  title: str,
  reason: str,
  objection: str,
  revisit: str,
  project: str,
  time,
  links: z.boolean(),
  references: z.array(str).optional(),
})
const checks = z.object({
  status: z.enum(['pass', 'failed', 'skipped']),
  command: str,
  log: str,
  reason: z.enum(['dependencies', 'empty', 'environment', 'cancelled', 'timeout']).optional(),
})
export const reviewSchema = z.object({
  checks: checks.optional(),
  hashes: z.record(str, str),
  retained: z.boolean().optional(),
  key: uuid,
  root: str,
  worktree: str,
  branch: str,
  base: str.regex(/^[a-f0-9]{40,64}$/),
  plan: str,
  id: member,
  choice,
  paths: z.array(str),
  patch: str,
  note: str,
  when: time,
  chat: uuid,
  state: z.enum(['pending', 'accepted', 'rejected']),
})
export function readJson<T>(schema: z.ZodType<T>, input: unknown): T {
  try {
    return schema.parse(JSON.parse(String(input)))
  } catch {
    throw Error('تعذّر التحقق من السجل المحفوظ. احتفظ بنسخة احتياطية.')
  }
}
