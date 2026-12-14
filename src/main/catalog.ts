import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { ids, type Catalog, type Config } from '../types.ts'
const levels = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export function catalog(): Catalog {
  const codex: Catalog['codex'] = { auto: ['auto', ...levels.slice(0, 4)] }
  try {
    const entries = z
      .object({
        models: z.array(
          z.object({
            visibility: z.string().optional(),
            slug: z.string(),
            supported_reasoning_levels: z.array(z.object({ effort: z.string() })).nullish(),
          }),
        ),
      })
      .parse(JSON.parse(readFileSync(join(homedir(), '.codex/models_cache.json'), 'utf8'))).models
    for (const m of entries) {
      if (m.visibility !== 'list' || !/^gpt-[a-z0-9.-]+$/.test(m.slug)) continue
      codex[m.slug] = [
        'auto',
        ...levels.filter((level) =>
          m.supported_reasoning_levels?.some((x: { effort: string }) => x.effort === level),
        ),
      ]
    }
  } catch {}
  const regular = ['auto', 'low', 'medium', 'high']
  const gemini = ['low', 'medium', 'high', 'xhigh']
  return {
    codex,
    claude: {
      auto: [...regular, 'xhigh', 'max'],
      sonnet: regular,
      opus: [...regular, 'xhigh', 'max'],
      fable: [...regular, 'xhigh', 'max'],
    },
    agy: { 'gemini-4-hydrogen': gemini, 'gemini-4-neon': gemini, 'gemini-4-carbon': gemini.slice(0, 3) },
  }
}
export const models = catalog()
export const member = z.enum(ids)
export const choice = z.object({
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,150}$/),
  effort: z.string().regex(/^[a-z0-9_-]{1,30}$/),
})
export const storedConfig = z.object({
  active: z.array(member).min(1).max(3),
  choices: z.object({ codex: choice, claude: choice, agy: choice }),
  mode: z.enum(['parallel', 'summary', 'debate']),
  rounds: z.number().int().min(1).max(2),
  judge: member,
})
export const configSchema = storedConfig.refine(
  (c) =>
    new Set(c.active).size === c.active.length &&
    c.active.includes(c.judge) &&
    (c.mode !== 'debate' || c.active.length >= 2) &&
    ids.every(
      (id) =>
        Object.hasOwn(models[id], c.choices[id].model) &&
        models[id][c.choices[id].model]?.includes(c.choices[id].effort),
    ),
)
export const defaults: Config = {
  active: [...ids],
  choices: {
    codex: { model: 'auto', effort: 'auto' },
    claude: { model: 'auto', effort: 'auto' },
    agy: { model: 'gemini-4-hydrogen', effort: 'medium' },
  },
  judge: 'codex',
  mode: 'parallel',
  rounds: 1,
}

export function updateGemini(output: string) {
  for (const line of output.split('\n')) {
    const match = /^(gemini-[a-z0-9.-]+)-(low|medium|high|xhigh|max|none)(?:\s|$)/.exec(line)
    if (!match?.[1] || !match[2]) continue
    const efforts = (models.agy[match[1]] ??= [])
    if (!efforts.includes(match[2])) efforts.push(match[2])
  }
}
export const customClaude = z
  .string()
  .trim()
  .regex(/^claude-[a-z0-9][a-z0-9.-]{1,100}$/)
export function addClaude(name: string) {
  models.claude[customClaude.parse(name)] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
}
