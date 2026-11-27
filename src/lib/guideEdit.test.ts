import { describe, expect, it } from 'vitest'
import qingdao from '../trips/qingdao-2027'
import type { Day, DayItem } from '../trips/registry'
import { materializeDoc, type GuideDoc } from './guideDoc'
import {
  addDay, canRestore, countItems, fromDraft, move, moveItemToDay, newId, normalizeDraft, removeById, removeDay, restoreRemoved, takeOut, toDraft, upsert, type Draft,
} from './guideEdit'

const seq = () => { let n = 0; return () => `id${++n}` }
const item = (o: Partial<DayItem> = {}): DayItem => ({ time: '09:30', title: 'A', body: '', zh: [], tags: [], minor: false, ...o })
const day = (o: Partial<Day> = {}): Day => ({
  label: 'DAY 1', title: 'd', transport: '', accent: '#5B6B78', city: '青岛', date: '2027-01-14', tz: '+08:00',
  items: [], cards: [], photos: [], ...o,
})
const doc = (days: Day[]): GuideDoc => ({ days, phrases: [{ section: 's', items: [{ meaning: 'm', zh: '中', pinyin: '', read: '' }] }] })

describe('toDraft / fromDraft', () => {
  it('round-trips the bundled plan', () => {
    const m = materializeDoc(qingdao)
    expect(fromDraft(toDraft(m))).toEqual(m)
  })

  it('gives every entry an id, and fromDraft strips them all', () => {
    const d = toDraft(doc([day({ items: [item()], cards: [{ title: 'c', body: '', zh: [] }], photos: [{ src: '/trips/a.webp', caption: '' }] })]), seq())
    expect(d.days[0].id).toBeTruthy()
    expect(d.days[0].items[0].id).toBeTruthy()
    expect(d.days[0].cards[0].id).toBeTruthy()
    expect(d.days[0].photos[0].id).toBeTruthy()
    expect(d.phrases[0].id).toBeTruthy()
    expect(d.phrases[0].items[0].id).toBeTruthy()
    expect(JSON.stringify(fromDraft(d))).not.toContain('"id"')
  })

  // AC-35
  it('items with identical title/time keep distinct ids', () => {
    const d = toDraft(doc([day({ items: [item(), item(), item()] })]))
    const ids = d.days[0].items.map((x) => x.id)
    expect(new Set(ids).size).toBe(3)
  })

  it('does not share references with the source doc', () => {
    const src = doc([day({ items: [item({ zh: ['中'] })] })])
    const d = toDraft(src)
    d.days[0].items[0].zh.push('x')
    expect(src.days[0].items[0].zh).toEqual(['中'])
  })

  it('newId gives unique strings', () => {
    expect(new Set(Array.from({ length: 50 }, newId)).size).toBe(50)
  })
})

describe('move', () => {
  const abc = ['A', 'B', 'C']
  it.each<[number, -1 | 1, string[]]>([
    [1, -1, ['B', 'A', 'C']], // AC-19
    [1, 1, ['A', 'C', 'B']],
    [0, -1, ['A', 'B', 'C']],
    [2, 1, ['A', 'B', 'C']],
    [5, -1, ['A', 'B', 'C']],
  ])('index %i dir %i', (i, dir, want) => {
    expect(move(abc, i, dir)).toEqual(want)
    expect(abc).toEqual(['A', 'B', 'C'])
  })
})

describe('days', () => {
  it('addDay appends an empty day with city/date/tz copied from the previous day (AC-12)', () => {
    const d = toDraft(doc([day({ city: '广州', date: '2027-01-13', tz: '+07:00', accent: '#2F7FB3' })]), seq())
    const next = addDay(d)
    expect(next.days).toHaveLength(2)
    expect(d.days).toHaveLength(1)
    const n = next.days[1]
    expect(n).toMatchObject({ label: 'DAY 2', title: '', city: '广州', date: '2027-01-13', tz: '+07:00', accent: '#2F7FB3', items: [], cards: [], photos: [] })
    expect(n.id).not.toBe(d.days[0].id)
  })

  it('addDay on an empty plan uses defaults', () => {
    const n = addDay({ days: [], phrases: [] }).days[0]
    expect(n).toMatchObject({ label: 'DAY 1', title: '', tz: '+08:00', accent: '#1F3A5F' })
    expect(n.date).toBeUndefined()
  })

  it('removeDay and countItems (AC-15)', () => {
    const d = toDraft(doc([day({ items: [item(), item()] }), day({ label: 'DAY 2' })]))
    expect(countItems(d, d.days[0].id)).toBe(2)
    expect(countItems(d, 'missing')).toBe(0)
    const r = removeDay(d, d.days[0].id)
    expect(r.days.map((x) => x.label)).toEqual(['DAY 2'])
    expect(removeDay(d, 'missing').days).toHaveLength(2)
  })
})

describe('moveItemToDay (AC-20)', () => {
  const build = (): Draft => toDraft(doc([
    day({ tz: '+07:00', items: [item({ title: 'X' }), item({ title: 'Y' })] }),
    day({ label: 'DAY 2', tz: '+08:00', items: [item({ title: 'Z' })] }),
    day({ label: 'DAY 3', tz: '+07:00', items: [] }),
  ]), seq())

  it('removes from the source day and appends to the target', () => {
    const d = build()
    const x = d.days[0].items[0]
    const r = moveItemToDay(d, d.days[0].id, x.id, d.days[1].id)
    expect(r.days[0].items.map((i) => i.title)).toEqual(['Y'])
    expect(r.days[1].items.map((i) => i.title)).toEqual(['Z', 'X'])
    expect(r.days[1].items[1].id).toBe(x.id)
    expect(d.days[0].items).toHaveLength(2) // input untouched
  })

  it('+07:00 day → +08:00 day keeps the absolute time with an explicit item tz', () => {
    const d = build()
    const r = moveItemToDay(d, d.days[0].id, d.days[0].items[0].id, d.days[1].id)
    expect(r.days[1].items[1].tz).toBe('+07:00')
  })

  it('an explicit tz equal to the target day tz is dropped', () => {
    let d = build()
    d = moveItemToDay(d, d.days[0].id, d.days[0].items[0].id, d.days[1].id) // tz +07:00 set
    const moved = d.days[1].items[1]
    const r = moveItemToDay(d, d.days[1].id, moved.id, d.days[2].id)
    expect('tz' in r.days[2].items[0]).toBe(false)
  })

  it('day without tz counts as +08:00', () => {
    const d = toDraft(doc([day({ tz: undefined, items: [item()] }), day({ tz: '+08:00' })]))
    const r = moveItemToDay(d, d.days[0].id, d.days[0].items[0].id, d.days[1].id)
    expect('tz' in r.days[1].items[0]).toBe(false)
  })

  it('unknown ids or same day → unchanged', () => {
    const d = build()
    expect(moveItemToDay(d, d.days[0].id, 'nope', d.days[1].id)).toBe(d)
    expect(moveItemToDay(d, d.days[0].id, d.days[0].items[0].id, 'nope')).toBe(d)
    expect(moveItemToDay(d, d.days[0].id, d.days[0].items[0].id, d.days[0].id)).toBe(d)
  })
})

describe('upsert / removeById', () => {
  const list = [{ id: 'a', v: 1 }, { id: 'b', v: 2 }]
  it('replaces in place by id', () => {
    expect(upsert(list, { id: 'b', v: 9 })).toEqual([{ id: 'a', v: 1 }, { id: 'b', v: 9 }])
  })
  it('appends a new id', () => {
    expect(upsert(list, { id: 'c', v: 3 }).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('removes by id (AC-21, AC-25)', () => {
    expect(removeById(list, 'a')).toEqual([{ id: 'b', v: 2 }])
    expect(removeById(list, 'zz')).toEqual(list)
    expect(list).toHaveLength(2)
  })
})

describe('normalizeDraft (draft resume goes through the sanitize boundary too)', () => {
  it('keeps ids and sanitizes content', () => {
    const d = toDraft(doc([day({ items: [item({ body: '<img src=x onerror=alert(1)>' })], photos: [{ src: '/trips/a.webp', caption: '' }] })]), seq())
    const n = normalizeDraft(JSON.parse(JSON.stringify(d)))!
    expect(n.days[0].id).toBe(d.days[0].id)
    expect(n.days[0].items[0].id).toBe(d.days[0].items[0].id)
    expect(n.days[0].photos[0].id).toBe(d.days[0].photos[0].id)
    expect(n.phrases[0].items[0].id).toBe(d.phrases[0].items[0].id)
    expect(n.days[0].items[0].body).not.toContain('<img')
  })

  it('round-trips a clean draft exactly', () => {
    const d = toDraft(materializeDoc(qingdao))
    expect(normalizeDraft(JSON.parse(JSON.stringify(d)))).toEqual(d)
  })

  it('drops unsafe photos without shifting the other ids', () => {
    const d = toDraft(doc([day({ photos: [{ src: 'javascript:x', caption: 'bad' }, { src: '/trips/ok.webp', caption: 'ok' }] })]), seq())
    const n = normalizeDraft(d)!
    expect(n.days[0].photos).toEqual([{ id: d.days[0].photos[1].id, src: '/trips/ok.webp', caption: 'ok' }])
  })

  it('missing or duplicate ids get fresh unique ones', () => {
    const raw = { days: [{ label: 'a', items: [{ title: 'x', id: 'same' }, { title: 'y', id: 'same' }, { title: 'z' }] }], phrases: [] }
    const ids = normalizeDraft(raw)!.days[0].items.map((i) => i.id)
    expect(ids[0]).toBe('same')
    expect(new Set(ids).size).toBe(3)
  })

  it('rejects a non-doc', () => {
    expect(normalizeDraft({ days: 1 })).toBeNull()
  })
})

describe('takeOut / restoreRemoved (undo after delete)', () => {
  const base = () => toDraft({
    days: [
      day({ label: 'DAY 1', items: [item({ title: 'a' }), item({ title: 'b' }), item({ title: 'c' })], cards: [{ title: 'c1', body: '', zh: [] }, { title: 'c2', body: '', zh: [] }], photos: [{ src: '/trips/a.webp', caption: '1' }, { src: '/trips/b.webp', caption: '2' }] }),
      day({ label: 'DAY 2' }),
      day({ label: 'DAY 3' }),
    ],
    phrases: [{ section: 's1', items: [] }, { section: 's2', items: [] }, { section: 's3', items: [] }],
  }, seq())

  it('item: removes it and restores at the same index with the same id', () => {
    const d = base()
    const mid = d.days[0].items[1]
    const { draft, removed } = takeOut(d, { kind: 'item', dayId: d.days[0].id, id: mid.id })
    expect(draft.days[0].items.map((x) => x.title)).toEqual(['a', 'c'])
    expect(removed).not.toBeNull()
    const back = restoreRemoved(draft, removed!)
    expect(back).toEqual(d)
    expect(back.days[0].items[1].id).toBe(mid.id)
  })

  it.each(['card', 'photo'] as const)('%s: round-trips', (kind) => {
    const d = base()
    const id = d.days[0][kind === 'card' ? 'cards' : 'photos'][0].id
    const { draft, removed } = takeOut(d, { kind, dayId: d.days[0].id, id })
    expect(restoreRemoved(draft, removed!)).toEqual(d)
  })

  it('day: restores at its position with its items', () => {
    const d = base()
    const { draft, removed } = takeOut(d, { kind: 'day', id: d.days[0].id })
    expect(draft.days).toHaveLength(2)
    expect(restoreRemoved(draft, removed!)).toEqual(d)
  })

  it('section: round-trips in the middle', () => {
    const d = base()
    const { draft, removed } = takeOut(d, { kind: 'section', id: d.phrases[1].id })
    expect(draft.phrases.map((s) => s.section)).toEqual(['s1', 's3'])
    expect(restoreRemoved(draft, removed!)).toEqual(d)
  })

  it('unknown id → nothing removed, draft untouched', () => {
    const d = base()
    const r = takeOut(d, { kind: 'item', dayId: d.days[0].id, id: 'nope' })
    expect(r.removed).toBeNull()
    expect(r.draft).toBe(d)
    expect(takeOut(d, { kind: 'item', dayId: 'nope', id: 'x' }).removed).toBeNull()
  })

  it('clamps the index when the list got shorter meanwhile', () => {
    const d = base()
    const day0 = d.days[0]
    const { draft, removed } = takeOut(d, { kind: 'item', dayId: day0.id, id: day0.items[2].id }) // index 2
    const shorter = { ...draft, days: draft.days.map((x, i) => (i === 0 ? { ...x, items: x.items.slice(0, 1) } : x)) }
    const back = restoreRemoved(shorter, removed!)
    expect(back.days[0].items.map((x) => x.title)).toEqual(['a', 'c'])
  })

  it('keeps other edits made after the delete', () => {
    const d = base()
    const { draft, removed } = takeOut(d, { kind: 'section', id: d.phrases[0].id })
    const edited = { ...draft, phrases: draft.phrases.map((s) => ({ ...s, section: s.section + '!' })) }
    const back = restoreRemoved(edited, removed!)
    expect(back.phrases.map((s) => s.section)).toEqual(['s1', 's2!', 's3!'])
  })

  it('parent day deleted meanwhile → cannot restore, draft returned as is', () => {
    const d = base()
    const day0 = d.days[0]
    const { draft, removed } = takeOut(d, { kind: 'item', dayId: day0.id, id: day0.items[0].id })
    const noDay = removeDay(draft, day0.id)
    expect(canRestore(noDay, removed!)).toBe(false)
    expect(restoreRemoved(noDay, removed!)).toBe(noDay)
  })

  it('already present (undone twice) → cannot restore, no duplicate', () => {
    const d = base()
    const { draft, removed } = takeOut(d, { kind: 'day', id: d.days[1].id })
    const once = restoreRemoved(draft, removed!)
    expect(canRestore(once, removed!)).toBe(false)
    expect(restoreRemoved(once, removed!)).toBe(once)
    expect(once.days).toHaveLength(3)
  })

  it('does not mutate its input', () => {
    const d = base()
    const copy = structuredClone(d)
    const { draft, removed } = takeOut(d, { kind: 'day', id: d.days[0].id })
    restoreRemoved(draft, removed!)
    expect(d).toEqual(copy)
  })
})
