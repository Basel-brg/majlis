import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createImageStore } from '../src/main/images.ts'
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_MESSAGE } from '../src/limits.ts'

// Minimal valid 1x1 transparent PNG.
const PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary')
const WEBP_BYTES = Buffer.from('RIFF\x04\x00\x00\x00WEBP', 'ascii')

async function makeTemp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'majlis-images-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('stageBase64 stores valid PNG with preview and strips data URL prefix', async (t) => {
  const dir = await makeTemp(t)
  const store = createImageStore(join(dir, 'store'))
  const base64 = PNG_BYTES.toString('base64')

  const staged = await store.stageBase64({
    name: 'shot.png',
    mime: 'image/png',
    base64: `data:image/png;base64,${base64}`,
  })
  assert.match(staged.id, /^[0-9a-f-]{36}$/)
  assert.equal(staged.name, 'shot.png')
  assert.equal(staged.mime, 'image/png')
  assert.equal(staged.bytes, PNG_BYTES.length)
  assert.equal(staged.preview, `data:image/png;base64,${base64}`)

  const [resolved] = await store.resolve([staged.id])
  assert.ok(resolved)
  assert.deepEqual(resolved.meta, {
    id: staged.id,
    name: 'shot.png',
    mime: 'image/png',
    bytes: PNG_BYTES.length,
  })
  assert.equal(resolved.base64, base64)
  assert.equal((await stat(resolved.path)).mode & 0o777, 0o600)
})

test('stageBase64 accepts JPEG, GIF, and WEBP magic bytes', async (t) => {
  const dir = await makeTemp(t)
  const store = createImageStore(join(dir, 'store'))
  const samples = [
    ['a.jpg', 'image/jpeg', JPEG_BYTES],
    ['b.gif', 'image/gif', GIF_BYTES],
    ['c.webp', 'image/webp', WEBP_BYTES],
  ]
  for (const [name, mime, bytes] of samples) {
    const img = await store.stageBase64({ name, mime, base64: bytes.toString('base64') })
    assert.equal(img.mime, mime)
    assert.equal(img.bytes, bytes.length)
  }
})

test('stageBase64 rejects forged PNG and oversized payloads', async (t) => {
  const dir = await makeTemp(t)
  const store = createImageStore(join(dir, 'store'))

  await assert.rejects(() =>
    store.stageBase64({
      name: 'fake.png',
      mime: 'image/png',
      base64: Buffer.from('not really a png').toString('base64'),
    }),
  )
  await assert.rejects(() =>
    store.stageBase64({
      name: 'mismatch.png',
      mime: 'image/png',
      base64: JPEG_BYTES.toString('base64'),
    }),
  )
  const oversized = Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_IMAGE_BYTES - PNG_BYTES.length + 1)])
  await assert.rejects(() =>
    store.stageBase64({
      name: 'huge.png',
      mime: 'image/png',
      base64: oversized.toString('base64'),
    }),
  )
})

test('stageFiles stages valid PNG file and rejects symlinks and bad counts', async (t) => {
  const dir = await makeTemp(t)
  const store = createImageStore(join(dir, 'store'))
  const filePath = join(dir, 'real.png')
  const linkPath = join(dir, 'link.png')
  await writeFile(filePath, PNG_BYTES)
  await symlink(filePath, linkPath)

  const [staged] = await store.stageFiles([filePath])
  assert.ok(staged)
  assert.equal(staged.name, 'real.png')
  assert.equal(staged.mime, 'image/png')
  assert.equal(staged.bytes, PNG_BYTES.length)

  await assert.rejects(() => store.stageFiles([linkPath]))
  await assert.rejects(() => store.stageFiles([]))
  await assert.rejects(() => store.stageFiles(Array(MAX_IMAGES_PER_MESSAGE + 1).fill(filePath)))
})

test('resolve, removeIds, and clearAll manage staged files safely', async (t) => {
  const dir = await makeTemp(t)
  const storeDir = join(dir, 'store')
  const store = createImageStore(storeDir)

  const first = await store.stageBase64({
    name: 'one.png',
    mime: 'image/png',
    base64: PNG_BYTES.toString('base64'),
  })
  const second = await store.stageBase64({
    name: 'two.png',
    mime: 'image/png',
    base64: PNG_BYTES.toString('base64'),
  })

  const [r1, r2] = await store.resolve([first.id, second.id])
  assert.ok(r1 && r2)

  await assert.rejects(() => store.resolve(['00000000-0000-4000-8000-000000000000']))
  await assert.rejects(() => store.resolve(Array(MAX_IMAGES_PER_MESSAGE + 1).fill(first.id)))

  await store.removeIds([first.id])
  await assert.rejects(() => access(r1.path))
  await assert.rejects(() => store.resolve([first.id]))
  const stillThere = await store.resolve([second.id])
  assert.equal(stillThere.length, 1)

  await store.clearAll()
  await assert.rejects(() => access(storeDir))
  await assert.rejects(() => store.resolve([second.id]))
})
