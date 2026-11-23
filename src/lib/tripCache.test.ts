import { describe, expect, it } from 'vitest'
import { readTripCache, writeTripCache, type KV } from './tripCache'
import type { Trip } from './types'

function mem(init?: Record<string, string>): KV & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(init ?? {}))
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } }
}

const trip: Trip = {
  id: 't1', slug: 'qingdao-2027', name: 'Qingdao', start_date: '2027-01-13', end_date: '2027-01-18',
  currency: 'CNY', rate_to_thb: 4.6,
}

describe('tripCache', () => {
  it('round-trips a trip', () => {
    const kv = mem()
    writeTripCache(trip, kv)
    expect(readTripCache('qingdao-2027', kv)).toEqual(trip)
  })

  it.each([
    ['missing', undefined],
    ['corrupt json', '{oops'],
    ['wrong shape', '{"id":1}'],
    ['other slug', JSON.stringify({ ...trip, slug: 'other' })],
    ['trashed', JSON.stringify({ ...trip, deleted_at: '2026-11-01T00:00:00Z' })],
  ])('returns null for %s', (_n, raw) => {
    const kv = mem(raw === undefined ? {} : { 'gogo-trip-cache-qingdao-2027': raw })
    expect(readTripCache('qingdao-2027', kv)).toBeNull()
  })

  it('does not throw when storage is blocked', () => {
    const kv: KV = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(() => writeTripCache(trip, kv)).not.toThrow()
    expect(readTripCache('qingdao-2027', kv)).toBeNull()
  })
})
