import type { Trip } from './types'

/** Last trip row loaded from the server, kept per device so the guide still opens offline. */
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

const key = (slug: string) => `gogo-trip-cache-${slug}`

function isTrip(v: unknown): v is Trip {
  if (!v || typeof v !== 'object') return false
  const t = v as Record<string, unknown>
  return typeof t.id === 'string' && typeof t.slug === 'string' && typeof t.name === 'string'
    && typeof t.currency === 'string' && typeof t.rate_to_thb === 'number'
}

export function readTripCache(slug: string, kv: KV = localStorage): Trip | null {
  try {
    const raw = kv.getItem(key(slug))
    if (!raw) return null
    const v: unknown = JSON.parse(raw)
    // a trashed trip is never shown from the cache
    return isTrip(v) && v.slug === slug && !v.deleted_at ? v : null
  } catch {
    return null
  }
}

export function writeTripCache(t: Trip, kv: KV = localStorage): void {
  try {
    kv.setItem(key(t.slug), JSON.stringify(t))
  } catch { /* storage blocked or full: cache is best-effort */ }
}
