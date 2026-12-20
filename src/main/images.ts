import { constants as fs } from 'node:fs'
import { lstat, mkdir, open, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import type { ImageAttachment, ImageMime, StoredImage } from '../types'
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_MESSAGE } from '../limits.ts'
import { imageMimeSchema, storedImageSchema } from './schemas.ts'
import { tr } from './locale.ts'

export type ResolvedImage = { meta: StoredImage; path: string; base64: string }

const EXTENSIONS: Record<ImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const MAX_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4

function detectMime(buf: Buffer): ImageMime | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
    return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 6) {
    const header = buf.subarray(0, 6).toString('ascii')
    if (header === 'GIF87a' || header === 'GIF89a') return 'image/gif'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp'
  return null
}

function sanitizeName(name: string, mime: ImageMime): string {
  const cleaned = basename(name)
    .replace(/[\u0000-\u001f\u007f\\/]/g, '')
    .trim()
    .slice(0, 200)
  return cleaned || `image.${EXTENSIONS[mime]}`
}

function validateBuffer(buf: Buffer, expectedMime?: ImageMime): ImageMime {
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES)
    throw Error(
      tr('حجم الصورة يجب أن يكون بين 1 بايت و5 ميجابايت', 'Image size must be between 1 byte and 5 MB'),
    )
  const detected = detectMime(buf)
  if (!detected || (expectedMime !== undefined && detected !== expectedMime))
    throw Error(
      tr(
        'صيغة الصورة غير مدعومة أو لا تطابق محتوى الملف',
        'Unsupported image format or content does not match declared type',
      ),
    )
  return detected
}

function decodeBase64(input: string): Buffer {
  const clean = input.replace(/^data:[^;,]+;base64,/i, '').replace(/\s+/g, '')
  if (
    !clean ||
    clean.length > MAX_BASE64_CHARS ||
    clean.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)
  )
    throw Error(tr('بيانات الصورة غير صالحة أو كبيرة جدًا', 'Image data is invalid or too large'))
  return Buffer.from(clean, 'base64')
}

async function readRegularBytes(p: string): Promise<Buffer> {
  const h = await open(p, fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK)
  try {
    const st = await h.stat()
    if (!st.isFile() || st.nlink !== 1 || st.size <= 0 || st.size > MAX_IMAGE_BYTES)
      throw Error(
        tr('يلزم ملف صورة عادي لا يتجاوز 5 ميجابايت', 'A regular image file up to 5 MB is required'),
      )
    const buf = Buffer.alloc(MAX_IMAGE_BYTES + 1)
    const { bytesRead } = await h.read(buf, 0, buf.length, 0)
    if (bytesRead !== st.size) throw Error(tr('تغيّر الملف أثناء القراءة', 'File changed while reading'))
    return buf.subarray(0, bytesRead)
  } finally {
    await h.close()
  }
}

export function createImageStore(dir: string) {
  const metaMap = new Map<string, { meta: StoredImage; path: string }>()

  async function save(name: string, mime: ImageMime, buf: Buffer): Promise<ImageAttachment> {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const id = randomUUID()
    const path = join(dir, `${id}.${EXTENSIONS[mime]}`)
    await writeFile(path, buf, { mode: 0o600, flag: 'wx' })
    const meta = storedImageSchema.parse({
      id,
      name: sanitizeName(name, mime),
      mime,
      bytes: buf.length,
    })
    metaMap.set(id, { meta, path })
    return { ...meta, preview: `data:${mime};base64,${buf.toString('base64')}` }
  }

  return {
    async stageBase64(input: { name: string; mime: ImageMime; base64: string }): Promise<ImageAttachment> {
      const mime = imageMimeSchema.parse(input.mime)
      const buf = decodeBase64(input.base64)
      validateBuffer(buf, mime)
      return save(input.name, mime, buf)
    },

    async stageFiles(paths: string[]): Promise<ImageAttachment[]> {
      if (paths.length < 1 || paths.length > MAX_IMAGES_PER_MESSAGE)
        throw Error(
          tr(
            `اختر من صورة واحدة إلى ${MAX_IMAGES_PER_MESSAGE} صور`,
            `Choose between 1 and ${MAX_IMAGES_PER_MESSAGE} images`,
          ),
        )
      const staged: ImageAttachment[] = []
      for (const p of paths) {
        if (!p) throw Error(tr('مسار الصورة غير صالح', 'Invalid image path'))
        const st = await lstat(p)
        if (st.isSymbolicLink() || !st.isFile())
          throw Error(
            tr(
              'لا يمكن استخدام الروابط أو الملفات الخاصة للصور',
              'Symlinks and special files cannot be used as images',
            ),
          )
        const buf = await readRegularBytes(p)
        const mime = validateBuffer(buf)
        staged.push(await save(basename(p), mime, buf))
      }
      return staged
    },

    async resolve(ids: string[]): Promise<ResolvedImage[]> {
      if (ids.length > MAX_IMAGES_PER_MESSAGE)
        throw Error(
          tr(
            `الحد الأقصى للصور في الرسالة هو ${MAX_IMAGES_PER_MESSAGE}`,
            `Maximum ${MAX_IMAGES_PER_MESSAGE} images per message`,
          ),
        )
      const resolved: ResolvedImage[] = []
      for (const id of ids) {
        const entry = metaMap.get(id)
        if (!entry) throw Error(tr('تعذّر العثور على الصورة المرفقة', 'Attached image not found'))
        const buf = await readRegularBytes(entry.path)
        validateBuffer(buf, entry.meta.mime)
        resolved.push({ meta: entry.meta, path: entry.path, base64: buf.toString('base64') })
      }
      return resolved
    },

    async removeIds(ids: string[]): Promise<void> {
      for (const id of ids) {
        const entry = metaMap.get(id)
        if (!entry) continue
        metaMap.delete(id)
        await rm(entry.path, { force: true })
      }
    },

    async clearAll(): Promise<void> {
      metaMap.clear()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
