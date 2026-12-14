import { z } from 'zod'
import type { Id } from '../types'
const usage = z.object({ output_tokens: z.number().nonnegative().optional() }).nullish()
const message = z.object({
  type: z.literal('item.completed'),
  item: z.object({ type: z.literal('agent_message'), text: z.string() }),
})
const codex = z.discriminatedUnion('type', [
  message,
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }).optional() }),
  z.object({ type: z.literal('turn.completed'), usage }),
])
const delta = z.object({
  event: z.object({ delta: z.object({ type: z.literal('text_delta'), text: z.string() }) }),
})
const claude = z.object({
  type: z.literal('result'),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  usage,
})
const agy = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('step_update'),
    step_update: z.object({ step_type: z.literal('agent_response'), text_delta: z.string() }),
  }),
  z.object({
    event: z.literal('result'),
    result: z.object({
      status: z.string(),
      response: z.string().optional(),
      error: z.string().nullish(),
      usage,
    }),
  }),
])
export function decode(
  id: Id,
  line: string,
): { text?: string; append?: boolean; failure?: string; tokens?: number } | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return
  }
  if (id === 'codex') {
    const event = codex.safeParse(raw).data
    if (event?.type === 'item.completed') return { text: event.item.text }
    if (event?.type === 'turn.failed') return { failure: event.error?.message ?? 'failed' }
    if (event?.type === 'turn.completed') return { tokens: event.usage?.output_tokens }
  } else if (id === 'claude') {
    const part = delta.safeParse(raw).data
    if (part) return { append: true, text: part.event.delta.text }
    const event = claude.safeParse(raw).data
    if (event)
      return event.is_error
        ? { failure: event.result ?? 'failed' }
        : { text: event.result, tokens: event.usage?.output_tokens }
  } else {
    const event = agy.safeParse(raw).data
    if (event?.event === 'step_update') return { append: true, text: event.step_update.text_delta }
    if (event?.event === 'result')
      return event.result.status === 'ERROR'
        ? { failure: event.result.error ?? 'failed' }
        : { text: event.result.response, tokens: event.result.usage?.output_tokens }
  }
}
