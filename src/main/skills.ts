import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { MAX_SKILL_CHARS } from '../limits.ts'
import type { GroupSkill, SkillInfo } from '../types'
import { groupSkillSchema } from './schemas.ts'

const MAX_SKILL_NAME_CHARS = 120
const MAX_SKILL_DESCRIPTION_CHARS = 400
const MAX_SKILL_BYTES = MAX_SKILL_CHARS * 4

function unquote(value: string): string {
  const trimmed = value.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    const inner = trimmed.slice(1, -1)
    return trimmed.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner
  }
  return trimmed
}

function parseFrontmatter(text: string): { name?: string; description?: string } {
  const normalized = text.replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized)
  const block = match?.[1]
  if (!block) return {}
  const lines = block.split(/\r?\n/)
  let name: string | undefined
  let description: string | undefined
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    const kv = /^(name|description):[ \t]*(.*)$/.exec(line)
    if (!kv) continue
    const key = kv[1]
    const rawValue = (kv[2] ?? '').trim()
    let value = ''
    if (rawValue === '|' || rawValue === '|-' || rawValue === '>' || rawValue === '>-') {
      const parts: string[] = []
      while (i + 1 < lines.length) {
        const next = lines[i + 1]
        if (next !== undefined && /^[ \t]+/.test(next)) {
          parts.push(next.trim())
          i++
        } else if (next === '') {
          parts.push('')
          i++
        } else {
          break
        }
      }
      value = parts.join(' ').replace(/\s+/g, ' ').trim()
    } else {
      value = unquote(rawValue)
    }
    if (key === 'name' && value) name = value
    if (key === 'description' && value) description = value
  }
  return { name, description }
}

function fallbackName(filePath: string): string {
  const file = basename(filePath)
  const parent = basename(dirname(filePath))
  const raw =
    /^skill\.md$/i.test(file) && parent && parent !== '.' ? parent : basename(file, extname(file)) || file
  return raw.trim().slice(0, MAX_SKILL_NAME_CHARS) || 'skill'
}

async function readRegularUtf8(filePath: string): Promise<string> {
  const info = await lstat(filePath)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw Error('Skill file must be a regular file')
  }
  if (info.size === 0) {
    throw Error('Skill file is empty')
  }
  if (info.size > MAX_SKILL_BYTES) {
    throw Error('Skill file exceeds the maximum allowed size')
  }
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW
  const handle = await open(filePath, flags)
  try {
    const fdStat = await handle.stat()
    if (!fdStat.isFile()) {
      throw Error('Skill file must be a regular file')
    }
    if (fdStat.size > MAX_SKILL_BYTES) {
      throw Error('Skill file exceeds the maximum allowed size')
    }
    const buf = await handle.readFile()
    if (buf.includes(0)) {
      throw Error('Skill file appears to be binary')
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    } catch {
      throw Error('Skill file is not valid UTF-8')
    }
    if (text.length > MAX_SKILL_CHARS) {
      throw Error('Skill file exceeds the maximum allowed size')
    }
    return text
  } finally {
    await handle.close()
  }
}

async function childDirs(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => join(dir, entry.name))
  } catch {
    return []
  }
}

export async function readSkillFile(filePath: string): Promise<GroupSkill> {
  const text = await readRegularUtf8(filePath)
  const content = text.trim()
  if (!content) {
    throw Error('Skill file is empty')
  }
  const meta = parseFrontmatter(content)
  const name = (meta.name?.trim() || fallbackName(filePath)).slice(0, MAX_SKILL_NAME_CHARS)
  return groupSkillSchema.parse({ name, content })
}

export async function listLocalSkills(): Promise<SkillInfo[]> {
  const home = homedir()
  const candidates: string[] = []
  const pluginRoots = await childDirs(join(home, '.gemini', 'config', 'plugins'))
  for (const pluginDir of pluginRoots) {
    const skillDirs = await childDirs(join(pluginDir, 'skills'))
    for (const skillDir of skillDirs) candidates.push(join(skillDir, 'SKILL.md'))
  }
  for (const root of [
    join(home, '.gemini', 'config', 'skills'),
    join(home, '.agents', 'skills'),
    join(home, '.claude', 'skills'),
  ]) {
    const skillDirs = await childDirs(root)
    for (const skillDir of skillDirs) candidates.push(join(skillDir, 'SKILL.md'))
  }
  const seen = new Set<string>()
  const skills: SkillInfo[] = []
  for (const candidate of candidates) {
    try {
      const text = await readRegularUtf8(candidate)
      if (!text.trim()) continue
      const real = await realpath(candidate)
      if (seen.has(real)) continue
      seen.add(real)
      const meta = parseFrontmatter(text)
      const name = (meta.name?.trim() || fallbackName(candidate)).slice(0, MAX_SKILL_NAME_CHARS)
      const description = (meta.description ?? '').trim().slice(0, MAX_SKILL_DESCRIPTION_CHARS)
      skills.push({ name, description, path: real })
    } catch {}
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
}
