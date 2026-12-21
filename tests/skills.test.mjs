import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_SKILL_CHARS } from '../src/limits.ts'
import { readSkillFile } from '../src/main/skills.ts'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'majlis-skills-test-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('readSkillFile parses YAML frontmatter name and preserves content', async () => {
  await withTempDir(async (dir) => {
    const skillDir = join(dir, 'fallback-dir')
    await mkdir(skillDir)
    const file = join(skillDir, 'SKILL.md')
    const content = '---\nname: brainstorming\ndescription: "Plan before coding"\n---\n\n# Steps\n1. Ask\n'
    await writeFile(file, content, 'utf8')
    const result = await readSkillFile(file)
    assert.equal(result.name, 'brainstorming')
    assert.equal(result.content, content.trim())
  })
})

test('readSkillFile falls back to parent directory for SKILL.md and filename otherwise', async () => {
  await withTempDir(async (dir) => {
    const skillDir = join(dir, 'my-custom-skill')
    await mkdir(skillDir)
    const skillFile = join(skillDir, 'SKILL.md')
    await writeFile(skillFile, '# No frontmatter\nFollow instructions.\n', 'utf8')
    assert.equal((await readSkillFile(skillFile)).name, 'my-custom-skill')

    const customFile = join(dir, 'review-guide.md')
    await writeFile(customFile, '# Review guide\nCheck edge cases.\n', 'utf8')
    assert.equal((await readSkillFile(customFile)).name, 'review-guide')
  })
})

test('readSkillFile rejects files exceeding MAX_SKILL_CHARS', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'SKILL.md')
    await writeFile(file, 'a'.repeat(MAX_SKILL_CHARS + 1), 'utf8')
    await assert.rejects(() => readSkillFile(file), /maximum allowed size/i)
  })
})

test('readSkillFile rejects symlinks and binary files', async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, 'real.md')
    await writeFile(target, '# Real skill\n', 'utf8')
    const link = join(dir, 'link.md')
    await symlink(target, link)
    await assert.rejects(() => readSkillFile(link), /regular file|symlink/i)

    const binary = join(dir, 'binary.md')
    await writeFile(binary, Buffer.from([0x23, 0x20, 0x00, 0x61]))
    await assert.rejects(() => readSkillFile(binary), /binary/i)
  })
})
