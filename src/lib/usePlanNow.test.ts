import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { usePlanNow } from './usePlanNow'
import type { Day, Guide } from '../trips/registry'
import { guides } from '../trips/registry'

const base = guides['qingdao-2027']
const day = (date: string, tz: string, times: string[]): Day => ({
  label: 'DAY', title: 't', transport: '', accent: '#123456', date, tz, cards: [], photos: [],
  items: times.map((time) => ({ time, title: time, body: '', zh: [], tags: [], minor: false })),
})
const withDays = (days: Day[]): Guide => ({ ...base, days })

describe('usePlanNow', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.parse('2027-01-14T10:00:00+08:00')) })
  afterEach(() => { vi.useRealTimers() })

  it('recomputes the timeline when the guide ref changes (AC-06)', () => {
    const g = shallowRef<Guide | null>(withDays([day('2027-01-14', '+08:00', ['09:00', '12:00'])]))
    const scope = effectScope()
    const { state, timeline } = scope.run(() => usePlanNow(g))!
    expect(timeline.value).toHaveLength(2)
    expect(state.value).toMatchObject({ kind: 'during', current: { day: 0, item: 0 } })

    g.value = withDays([day('2027-01-14', '+08:00', ['11:00', '12:00'])])
    expect(state.value).toMatchObject({ kind: 'before', next: { day: 0, item: 0 } })

    g.value = null
    expect(timeline.value).toEqual([])
    scope.stop()
  })

  it('uses the stored date/tz of each day, not the index (AC-07)', () => {
    // 09:30 at +07:00 is 10:30 at +08:00 → still ahead at 10:00 +08:00
    const g = shallowRef<Guide | null>(withDays([day('2027-01-14', '+07:00', ['09:30'])]))
    const scope = effectScope()
    const { state } = scope.run(() => usePlanNow(() => g.value))!
    expect(state.value).toMatchObject({ kind: 'before', minsToNext: 30 })
    scope.stop()
  })

  it('accepts a plain value and ticks the clock', () => {
    const scope = effectScope()
    const { now } = scope.run(() => usePlanNow(withDays([])))!
    const t0 = now.value
    vi.advanceTimersByTime(30_000)
    expect(now.value).toBe(t0 + 30_000)
    scope.stop()
    vi.advanceTimersByTime(30_000)
    expect(now.value).toBe(t0 + 30_000) // timer cleared with the scope
  })
})
