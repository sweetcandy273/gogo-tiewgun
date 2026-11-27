import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { removeDay, toDraft, type Draft } from './guideEdit'
import { UNDO_MS, useUndo } from './useUndo'

const seq = () => { let n = 0; return () => `id${++n}` }
function setup() {
  const draft = shallowRef<Draft>(toDraft({
    days: [1, 2].map((n) => ({ label: `DAY ${n}`, title: 't', transport: '', accent: '#000', items: [{ time: '', title: `i${n}`, body: '', zh: [], tags: [], minor: false }], cards: [], photos: [] })),
    phrases: [{ section: 's', items: [] }],
  }, seq()))
  const ed = { draft, update: (fn: (d: Draft) => Draft) => { draft.value = fn(draft.value) } }
  return { draft, undo: useUndo(ed) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useUndo', () => {
  it('remove → pending; undo restores at the same index and clears the toast', () => {
    const { draft, undo } = setup()
    const before = draft.value
    const it = before.days[0].items[0]
    undo.remove({ kind: 'item', dayId: before.days[0].id, id: it.id }, 'รายการ')
    expect(draft.value.days[0].items).toHaveLength(0)
    expect(undo.visible.value).toBe(true)
    undo.undo()
    expect(draft.value).toEqual(before)
    expect(undo.visible.value).toBe(false)
  })

  it('expires after ~6 s and the delete stays', () => {
    const { draft, undo } = setup()
    undo.remove({ kind: 'section', id: draft.value.phrases[0].id })
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(undo.visible.value).toBe(true)
    vi.advanceTimersByTime(2)
    expect(undo.visible.value).toBe(false)
    undo.undo() // no-op
    expect(draft.value.phrases).toHaveLength(0)
  })

  it('hidden when the parent day was deleted meanwhile; a newer delete replaces the older one', () => {
    const { draft, undo } = setup()
    const [d1, d2] = draft.value.days
    undo.remove({ kind: 'item', dayId: d1.id, id: d1.items[0].id })
    draft.value = removeDay(draft.value, d1.id)
    expect(undo.visible.value).toBe(false)
    undo.remove({ kind: 'item', dayId: d2.id, id: d2.items[0].id })
    expect(undo.visible.value).toBe(true)
    undo.undo()
    expect(draft.value.days[0].items[0].title).toBe('i2')
  })

  it('unknown target shows nothing', () => {
    const { undo } = setup()
    undo.remove({ kind: 'day', id: 'nope' })
    expect(undo.visible.value).toBe(false)
  })
})
