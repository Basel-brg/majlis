import { z } from 'zod'
import type { Id } from '../types'
import { sessionIdSchema } from './schemas.ts'
const usage = z.object({ output_tokens: z.number().nonnegative().optional() }).nullish()
function validSessionId(value: unknown): string | undefined {
  const parsed = sessionIdSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
const message = z.object({
  type: z.literal('item.completed'),
  item: z.object({ type: z.literal('agent_message'), text: z.string() }),
})
const codex = z.discriminatedUnion('type', [
  z.object({ type: z.literal('thread.started'), thread_id: z.string() }),
  message,
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }).optional() }),
  z.object({ type: z.literal('turn.completed'), usage }),
])
const delta = z.object({
  event: z.object({ delta: z.object({ type: z.literal('text_delta'), text: z.string() }) }),
})
const claudeSystem = z.object({
  type: z.literal('system'),
  session_id: z.string().optional(),
})
const claude = z.object({
  type: z.literal('result'),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  session_id: z.string().optional(),
  usage,
})
const agy = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('session_started'),
    conversation_id: z.string().optional(),
    session_id: z.string().optional(),
  }),
  z.object({
    event: z.literal('init'),
    conversation_id: z.string().optional(),
    session_id: z.string().optional(),
  }),
  z.object({
    event: z.literal('step_update'),
    step_update: z.object({ step_type: z.literal('agent_response'), text_delta: z.string() }),
  }),
  z.object({
    event: z.literal('result'),
    conversation_id: z.string().optional(),
    session_id: z.string().optional(),
    result: z.object({
      status: z.string(),
      response: z.string().optional(),
      error: z.string().nullish(),
      conversation_id: z.string().optional(),
      session_id: z.string().optional(),
      usage,
    }),
  }),
])
export function decode(
  id: Id,
  line: string,
): { text?: string; append?: boolean; failure?: string; tokens?: number; sessionId?: string } | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return
  }
  if (id === 'codex') {
    const event = codex.safeParse(raw).data
    if (event?.type === 'thread.started') {
      const sessionId = validSessionId(event.thread_id)
      return sessionId ? { sessionId } : undefined
    }
    if (event?.type === 'item.completed') return { text: event.item.text }
    if (event?.type === 'turn.failed') return { failure: event.error?.message ?? 'failed' }
    if (event?.type === 'turn.completed') return { tokens: event.usage?.output_tokens }
  } else if (id === 'claude') {
    const part = delta.safeParse(raw).data
    if (part) return { append: true, text: part.event.delta.text }
    const sys = claudeSystem.safeParse(raw).data
    if (sys) {
      const sessionId = validSessionId(sys.session_id)
      return sessionId ? { sessionId } : undefined
    }
    const event = claude.safeParse(raw).data
    if (event) {
      const sessionId = validSessionId(event.session_id)
      return event.is_error
        ? { failure: event.result ?? 'failed', ...(sessionId ? { sessionId } : {}) }
        : { text: event.result, tokens: event.usage?.output_tokens, ...(sessionId ? { sessionId } : {}) }
    }
  } else {
    const event = agy.safeParse(raw).data
    if (event?.event === 'session_started' || event?.event === 'init') {
      const sessionId = validSessionId(event.conversation_id) ?? validSessionId(event.session_id)
      return sessionId ? { sessionId } : undefined
    }
    if (event?.event === 'step_update') return { append: true, text: event.step_update.text_delta }
    if (event?.event === 'result') {
      const sessionId =
        validSessionId(event.result.conversation_id) ??
        validSessionId(event.result.session_id) ??
        validSessionId(event.conversation_id) ??
        validSessionId(event.session_id)
      return event.result.status === 'ERROR'
        ? { failure: event.result.error ?? 'failed', ...(sessionId ? { sessionId } : {}) }
        : {
            text: event.result.response,
            tokens: event.result.usage?.output_tokens,
            ...(sessionId ? { sessionId } : {}),
          }
    }
  }
}
