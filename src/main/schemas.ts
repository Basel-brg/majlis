import { z } from 'zod'
import { storedConfig, member, choice } from './catalog.ts'
import { reportSchema } from './council.ts'
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  MAX_PINS,
  MAX_QUOTE_EXCERPT_CHARS,
  MAX_ROLE_CHARS,
  MAX_SKILL_CHARS,
} from '../limits.ts'
const str = z.string(),
  time = z.number().nonnegative(),
  uuid = z.string().uuid()
export const sessionIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/)
export const sessionStateSchema = z.object({
  id: sessionIdSchema,
  seenTurn: time.int(),
  skillVersion: time.int().optional(),
  rolesVersion: time.int().optional(),
  attachmentDigest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
})
export const groupSkillSchema = z.object({
  name: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(MAX_SKILL_CHARS),
})
export const quoteSchema = z.object({
  turn: time.int(),
  author: z.union([z.literal('user'), member]),
  excerpt: z.string().trim().min(1).max(MAX_QUOTE_EXCERPT_CHARS),
})
export const pinnedMessageSchema = z.object({
  key: z.string().trim().min(1).max(64),
  turn: time.int(),
  author: z.union([z.literal('user'), member]),
  excerpt: z.string().trim().min(1).max(MAX_QUOTE_EXCERPT_CHARS),
})
export const imageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
export const storedImageSchema = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(200),
  mime: imageMimeSchema,
  bytes: z.number().int().positive().max(MAX_IMAGE_BYTES),
})
export const chatKindSchema = z.enum(['council', 'group'])
export const groupOrderSchema = z.enum(['rotate', 'fixed'])
export const groupModeSchema = z.enum(['sequential', 'parallel'])
export const workspaceModeSchema = z.enum(['readonly', 'readwrite'])
export const workspaceConfigSchema = z.object({
  key: uuid.optional(),
  root: z.string().trim().min(1).max(4096),
  name: z.string().trim().min(1).max(255),
  mode: workspaceModeSchema,
})
export const groupRolesSchema = z.partialRecord(member, z.string().trim().max(MAX_ROLE_CHARS))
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
    images: z.array(storedImageSchema).max(MAX_IMAGES_PER_MESSAGE).optional(),
    mentions: z.array(member).max(3).optional(),
    order: z.array(member).max(3).optional(),
    quote: quoteSchema.optional(),
    judge: reply.optional(),
    report: reportSchema.optional(),
    raw: str.optional(),
    notice: str.optional(),
  })
  .passthrough()
export const chatSchema = z
  .object({
    temporary: z.literal(false).optional(),
    pinned: z.boolean().optional(),
    kind: chatKindSchema.optional(),
    groupOrder: groupOrderSchema.optional(),
    groupMode: groupModeSchema.optional(),
    groupRoles: groupRolesSchema.optional(),
    rolesVersion: time.int().optional(),
    pins: z.array(pinnedMessageSchema).max(MAX_PINS).optional(),
    workspace: workspaceConfigSchema.optional(),
    skill: groupSkillSchema.optional(),
    skillVersion: time.int().optional(),
    sessions: z.partialRecord(member, sessionStateSchema).optional(),
    id: uuid,
    title: str,
    turns: z.array(turn),
  })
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
