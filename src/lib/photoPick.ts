/** Choosing a photo for a guide day (PhotoForm): upload from the device or pick a bundled trip photo. */
import { safePhotoSrc } from './guideDoc'
import { isNetworkError } from './outbox'

export const OFFLINE_UPLOAD_MESSAGE = 'ต้องออนไลน์เพื่ออัปโหลดรูป'
export const TOO_BIG_MESSAGE = 'รูปใหญ่เกิน 5 MB หลังย่อแล้ว ลองเลือกรูปอื่น'
export const BAD_SRC_MESSAGE = 'ใช้ที่อยู่รูปนี้ไม่ได้'
/** same limit as the 'clothes' bucket (002_outfits.sql) */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
/** storage folder for guide photos: clothes/guide/<tripId>/<uuid>.jpg */
export const GUIDE_PHOTO_PREFIX = 'guide/'

export interface PhotoDeps {
  online: () => boolean
  compress: (f: File) => Promise<Blob>
  upload: (tripId: string, blob: Blob, prefix?: string) => Promise<{ url: string; path: string }>
  /** demo mode stores data: URLs */
  allowData: boolean
}

/** Shrink and upload; resolves to a src that passes safePhotoSrc, or rejects with a Thai message. */
export async function uploadGuidePhoto(tripId: string, file: File, deps: PhotoDeps): Promise<string> {
  if (!deps.online()) throw new Error(OFFLINE_UPLOAD_MESSAGE)
  const blob = await deps.compress(file)
  if (blob.size > MAX_PHOTO_BYTES) throw new Error(TOO_BIG_MESSAGE)
  let url: string
  try {
    url = (await deps.upload(tripId, blob, GUIDE_PHOTO_PREFIX)).url
  } catch (e) {
    if (isNetworkError(e, deps.online())) throw new Error(OFFLINE_UPLOAD_MESSAGE)
    throw e
  }
  const src = safePhotoSrc(url, { allowData: deps.allowData })
  if (!src) throw new Error(BAD_SRC_MESSAGE)
  return src
}

/** Bundled photos of this trip (served from /trips/<slug>/), unique, in the order given. */
export function bundledPhotos(slug: string, srcs: readonly (string | null | undefined)[]): string[] {
  const base = `/trips/${slug}/`
  const out: string[] = []
  for (const s of srcs) {
    const v = typeof s === 'string' ? safePhotoSrc(s) : null
    if (v && v.startsWith(base) && !v.includes('..') && !out.includes(v)) out.push(v)
  }
  return out
}
