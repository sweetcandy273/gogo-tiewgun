import { inject, type InjectionKey, type Ref, type ShallowRef } from 'vue'
import type { Guide } from '../trips/registry'
import type { GuideDoc } from './guideDoc'
import type { Trip } from './types'
import type { GuideMeta } from './useGuide'

export interface TripCtx {
  trip: Ref<Trip>
  /** bundled code parts + stored/cached/bundled days & phrases; every HTML string in it is sanitizeRich output */
  guide: Readonly<ShallowRef<Guide | null>>
  meta: Readonly<Ref<GuideMeta>>
  base: string
  /** after guide_save ok: show `data` as `version` and cache it (false if data fails normalizeDoc) */
  applySaved(data: GuideDoc, version: number): boolean
  /** fetch guide_get again; resolves when guide/meta are updated */
  reloadGuide(): Promise<void>
}
export const TripKey: InjectionKey<TripCtx> = Symbol('trip')

export function useTrip(): TripCtx {
  const ctx = inject(TripKey)
  if (!ctx) throw new Error('useTrip() must be used inside TripLayout')
  return ctx
}
