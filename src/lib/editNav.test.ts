import { describe, expect, it } from 'vitest'
import {
  accentOptions, dayIdAt, dayName, describeErrors, errorTarget, isEditPath, leaveNeedsConfirm, parseDayIndex, tzOptions,
} from './editNav'
import type { Draft, DraftDay } from './guideEdit'

const day = (id: string, label: string, extra: Partial<DraftDay> = {}): DraftDay => ({
  id, label, title: 't', transport: '', accent: '#1F3A5F', items: [], cards: [], photos: [], ...extra,
})
const draft: Draft = {
  days: [day('a', 'DAY 1'), day('b', ''), day('c', 'DAY 3')],
  phrases: [{ id: 's1', section: 'ทักทาย', items: [] }, { id: 's2', section: '', items: [] }],
}

describe('isEditPath', () => {
  const base = '/t/qingdao-2027'
  it.each([
    ['/t/qingdao-2027/edit', true],
    ['/t/qingdao-2027/edit/', true],
    ['/t/qingdao-2027/edit/day/x', true],
    ['/t/qingdao-2027/edit/phrases', true],
    ['/t/qingdao-2027/edit?day=2', true],
    ['/t/qingdao-2027/edit#x', true],
    ['/t/qingdao-2027/editor', false],
    ['/t/qingdao-2027', false],
    ['/t/qingdao-2027/day/2', false],
    ['/t/other/edit', false],
    ['/', false],
  ])('%s → %s', (p, want) => {
    expect(isEditPath(p, base)).toBe(want)
  })
})

describe('leaveNeedsConfirm', () => {
  const base = '/t/x'
  it('asks only when dirty and leaving the editor', () => {
    expect(leaveNeedsConfirm(true, '/t/x/day/1', base)).toBe(true)
    expect(leaveNeedsConfirm(true, '/', base)).toBe(true)
    expect(leaveNeedsConfirm(true, '/t/x/edit/day/a', base)).toBe(false)
    expect(leaveNeedsConfirm(false, '/t/x/day/1', base)).toBe(false)
  })
})

describe('dayName', () => {
  it('uses the label, else the position', () => {
    expect(dayName(draft.days[0], 0)).toBe('DAY 1')
    expect(dayName(draft.days[1], 1)).toBe('วันที่ 2')
  })
})

describe('parseDayIndex / dayIdAt', () => {
  it.each([
    ['0', 0], ['2', 2], ['3', null], ['-1', null], ['1.5', null], ['x', null], ['', null], [undefined, null], [['1'], 1],
  ])('%s → %s', (q, want) => {
    expect(parseDayIndex(q as unknown, 3)).toBe(want)
  })
  it('maps an index to the draft day id', () => {
    expect(dayIdAt(draft, '1')).toBe('b')
    expect(dayIdAt(draft, '9')).toBeNull()
  })
})

describe('errorTarget', () => {
  it('points day errors at the day id and phrase errors at the phrases page', () => {
    expect(errorTarget('days[2].items[0].title', draft)).toEqual({ kind: 'day', id: 'c', index: 2 })
    expect(errorTarget('days[0].label', draft)).toEqual({ kind: 'day', id: 'a', index: 0 })
    expect(errorTarget('phrases[1].section', draft)).toEqual({ kind: 'phrases', index: 1 })
    expect(errorTarget('days[7].title', draft)).toBeNull()
    expect(errorTarget('', draft)).toBeNull()
  })
})

describe('describeErrors', () => {
  it('prefixes each message with where it is, keeping the path', () => {
    const out = describeErrors([
      { path: 'days[1].title', msg: 'ใส่หัวข้อวัน' },
      { path: 'days[2].items[3].time', msg: 'เวลาต้องเป็น HH:MM หรือเว้นว่าง' },
      { path: 'phrases[0].items[1].zh', msg: 'ใส่ภาษาจีน' },
      { path: 'phrases[1].section', msg: 'ใส่ชื่อหมวด' },
      { path: '', msg: 'แผนใหญ่เกินไป' },
    ], draft)
    expect(out).toEqual([
      { path: 'days[1].title', msg: 'วันที่ 2: ใส่หัวข้อวัน' },
      { path: 'days[2].items[3].time', msg: 'DAY 3 รายการที่ 4: เวลาต้องเป็น HH:MM หรือเว้นว่าง' },
      { path: 'phrases[0].items[1].zh', msg: 'คำศัพท์ ทักทาย ข้อ 2: ใส่ภาษาจีน' },
      { path: 'phrases[1].section', msg: 'คำศัพท์ หมวดที่ 2: ใส่ชื่อหมวด' },
      { path: '', msg: 'แผนใหญ่เกินไป' },
    ])
  })
})

describe('tzOptions', () => {
  it('lists whole-hour offsets with Thailand and China first-class, sorted', () => {
    const o = tzOptions()
    expect(o).toContain('+07:00')
    expect(o).toContain('+08:00')
    expect(o).toContain('-05:00')
    expect(o).toContain('+05:30')
    expect(new Set(o).size).toBe(o.length)
  })
  it('keeps an unusual current value selectable', () => {
    expect(tzOptions('+05:45')).toContain('+05:45')
    expect(tzOptions('junk')).not.toContain('junk')
  })
})

describe('accentOptions', () => {
  it('defaults plus the accents already used, unique (case-insensitive), current included', () => {
    const o = accentOptions(['#5b6b78', '#ABCDEF', 'red'], '#123456')
    expect(o).toContain('#123456')
    expect(o).toContain('#ABCDEF')
    expect(o.filter((c) => c.toUpperCase() === '#5B6B78')).toHaveLength(1)
    expect(o).not.toContain('red')
  })
})
