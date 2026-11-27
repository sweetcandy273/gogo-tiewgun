import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bundledPhotos, MAX_PHOTO_BYTES, OFFLINE_UPLOAD_MESSAGE, TOO_BIG_MESSAGE, uploadGuidePhoto, type PhotoDeps } from './photoPick'

const file = { type: 'image/jpeg', size: 10 } as unknown as File
const small = { size: 1000 } as Blob

function deps(over: Partial<PhotoDeps> = {}): PhotoDeps & { upload: ReturnType<typeof vi.fn> } {
  const upload = vi.fn(async (_t: string, _b: Blob, prefix?: string) => ({ url: `https://x.supabase.co/storage/v1/object/public/clothes/${prefix}t1/a.jpg`, path: 'p' }))
  return { online: () => true, compress: async () => small, upload, allowData: false, ...over } as PhotoDeps & { upload: ReturnType<typeof vi.fn> }
}

describe('uploadGuidePhoto', () => {
  beforeEach(() => { vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co') })
  afterEach(() => { vi.unstubAllEnvs() })
  it('shrinks, uploads under guide/ and returns the public url', async () => {
    const d = deps()
    await expect(uploadGuidePhoto('t1', file, d)).resolves.toBe('https://x.supabase.co/storage/v1/object/public/clothes/guide/t1/a.jpg')
    expect(d.upload).toHaveBeenCalledWith('t1', small, 'guide/')
  })
  it('offline is refused before compressing or uploading (AC-24)', async () => {
    const compress = vi.fn(async () => small)
    const d = deps({ online: () => false, compress })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow(OFFLINE_UPLOAD_MESSAGE)
    expect(compress).not.toHaveBeenCalled()
    expect(d.upload).not.toHaveBeenCalled()
  })
  it('a network error during upload becomes the offline message', async () => {
    const d = deps({ upload: vi.fn(async () => { throw new TypeError('Failed to fetch') }) })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow(OFFLINE_UPLOAD_MESSAGE)
  })
  it('> 5 MB after shrinking is refused (AC-23)', async () => {
    const d = deps({ compress: async () => ({ size: MAX_PHOTO_BYTES + 1 }) as Blob })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow(TOO_BIG_MESSAGE)
    expect(d.upload).not.toHaveBeenCalled()
  })
  it('non-image error from compress is passed through (Thai message from lib/image)', async () => {
    const d = deps({ compress: async () => { throw new Error('ไฟล์นี้ไม่ใช่รูปภาพ') } })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow('ไฟล์นี้ไม่ใช่รูปภาพ')
  })
  it('url that fails safePhotoSrc is refused (AC-39)', async () => {
    const d = deps({ upload: vi.fn(async () => ({ url: 'http://evil/x.jpg', path: '' })) })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow('ใช้ที่อยู่รูปนี้ไม่ได้')
  })
  it('a url on another host is refused even over https (Sec L5)', async () => {
    const d = deps({ upload: vi.fn(async () => ({ url: 'https://evil.example/storage/v1/object/public/clothes/a.jpg', path: '' })) })
    await expect(uploadGuidePhoto('t1', file, d)).rejects.toThrow('ใช้ที่อยู่รูปนี้ไม่ได้')
  })
  it('demo data: url only with allowData', async () => {
    const data = 'data:image/jpeg;base64,AAAA'
    await expect(uploadGuidePhoto('t1', file, deps({ upload: vi.fn(async () => ({ url: data, path: '' })) }))).rejects.toThrow()
    await expect(uploadGuidePhoto('t1', file, deps({ allowData: true, upload: vi.fn(async () => ({ url: data, path: '' })) }))).resolves.toBe(data)
  })
})

describe('bundledPhotos', () => {
  it('keeps unique safe /trips/<slug>/ paths in order', () => {
    expect(bundledPhotos('q', [
      '/trips/q/a.webp', '/trips/q/b.webp', '/trips/q/a.webp', '/trips/other/c.webp',
      'https://x.supabase.co/y.jpg', 'javascript:alert(1)', '', undefined, '/trips/q/../x.webp',
    ])).toEqual(['/trips/q/a.webp', '/trips/q/b.webp'])
  })
})
