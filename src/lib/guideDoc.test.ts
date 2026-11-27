import { describe, expect, it } from 'vitest'
import qingdao from '../trips/qingdao-2027'
import type { Day, DayItem, Guide } from '../trips/registry'
import {
  ACCENT_RE, DATE_RE, DOC_MAX_BYTES, DOC_WARN_BYTES, TAG_KINDS, TIME_RE, TZ_RE,
  docBytes, materializeDoc, mergeGuide, normalizeDoc, normalizeDocReport, safePhotoSrc, validateDoc, type GuideDoc,
} from './guideDoc'

const item = (o: Partial<DayItem> = {}): DayItem => ({ time: '09:30', title: 'ตลาด', body: '', zh: [], tags: [], minor: false, ...o })
const day = (o: Partial<Day> = {}): Day => ({
  label: 'DAY 1', title: 'วันแรก', transport: '', accent: '#5B6B78', city: '青岛', date: '2027-01-13', tz: '+08:00',
  items: [item()], cards: [], photos: [], ...o,
})
const doc = (o: Partial<GuideDoc> = {}): GuideDoc => ({
  days: [day()], phrases: [{ section: 'ทักทาย', items: [{ meaning: 'สวัสดี', zh: '你好', pinyin: 'nǐ hǎo', read: 'หนี เห่า' }] }], ...o,
})

describe('regexes', () => {
  it.each([['2027-01-13', true], ['2027-1-13', false], ['', false], ['2027-01-13x', false]])('DATE_RE %j', (v, want) => {
    expect(DATE_RE.test(v)).toBe(want)
  })
  it.each([['+08:00', true], ['-03:30', true], ['08:00', false], ['+8:00', false], ['', false]])('TZ_RE %j', (v, want) => {
    expect(TZ_RE.test(v)).toBe(want)
  })
  // plan times are labels: '~14:30', '→ 07:00', '16:00–19:05' are all real bundled values
  it.each([['', true], ['09:30', true], ['~14:30', true], ['→ 07:00', true], ['16:00–19:05', true], ['เช้า', false], ['9.30', false]])('TIME_RE %j', (v, want) => {
    expect(TIME_RE.test(v)).toBe(want)
  })
  it.each([['#1F3A5F', true], ['#abcdef', true], ['#abc', false], ['red', false], ['#1F3A5F;background:url(x)', false]])('ACCENT_RE %j', (v, want) => {
    expect(ACCENT_RE.test(v)).toBe(want)
  })
  it('limits', () => {
    expect(TAG_KINDS).toEqual(['ok', 'new', 'est', 'chk', 'nav'])
    expect(DOC_WARN_BYTES).toBe(350_000)
    expect(DOC_MAX_BYTES).toBe(400_000)
  })
})

describe('materializeDoc', () => {
  const m = materializeDoc(qingdao)

  it('gives every bundled day an explicit city, date and tz', () => {
    expect(m.days).toHaveLength(qingdao.days.length)
    for (const d of m.days) {
      expect(d.city).toMatch(/\S/)
      expect(d.date).toMatch(DATE_RE)
      expect(d.tz).toMatch(TZ_RE)
    }
    expect(m.days.map((d) => d.date)).toEqual(qingdao.days.map((d) => d.date))
  })

  it('keeps per-item tz (first two Phuket items are +07:00)', () => {
    expect(m.days[0].items[0].tz).toBe('+07:00')
    expect(m.days[0].items[1].tz).toBe('+07:00')
    expect(m.days[0].items[2].tz).toBeUndefined()
  })

  it('only carries days and phrases, and copies (no shared references)', () => {
    expect(Object.keys(m).sort()).toEqual(['days', 'phrases'])
    expect(m.days[0]).not.toBe(qingdao.days[0])
    expect(m.days[0].items).not.toBe(qingdao.days[0].items)
    expect(m.phrases).toEqual(qingdao.phrases)
  })

  it('defaults tz to +08:00 and city to the guide amapCity', () => {
    const g = { ...qingdao, amapCity: '北京', days: [{ ...day(), city: undefined, tz: undefined, date: undefined }] } as Guide
    const d = materializeDoc(g).days[0]
    expect(d.tz).toBe('+08:00')
    expect(d.city).toBe('北京')
    expect('date' in d).toBe(false)
  })

  // AC-37: the first import must look identical to the bundled plan
  it('survives normalizeDoc unchanged (bundled strings are already canonical)', () => {
    expect(normalizeDoc(m)).toEqual(m)
    expect(JSON.stringify(normalizeDoc(m))).toBe(JSON.stringify(m))
  })
})

describe('mergeGuide', () => {
  it('replaces days and phrases, keeps every code-only part', () => {
    const d = doc()
    const g = mergeGuide(qingdao, d)
    expect(g.days).toBe(d.days)
    expect(g.phrases).toBe(d.phrases)
    expect(g.hero).toBe(qingdao.hero)
    expect(g.flights).toBe(qingdao.flights)
    expect(g.hotels).toBe(qingdao.hotels)
    expect(g.budget).toBe(qingdao.budget)
    expect(g.checklist).toBe(qingdao.checklist)
  })
})

describe('safePhotoSrc', () => {
  const ORIGIN = 'https://abc.supabase.co'
  const OWN = 'https://abc.supabase.co/storage/v1/object/public/clothes/guide/t1/x.jpg'
  it.each<[string, string | null, boolean?]>([
    ['/trips/qingdao-2027/photo-01.webp', '/trips/qingdao-2027/photo-01.webp'],
    [OWN, OWN],
    ['  /trips/x.webp  ', '/trips/x.webp'],
    // other hosts, even https and even supabase.co of another project
    ['https://evil.example/storage/v1/object/public/clothes/x.jpg', null],
    ['https://other.supabase.co/storage/v1/object/public/clothes/x.jpg', null],
    ['https://abc.supabase.co.evil.example/storage/v1/object/public/x.jpg', null],
    ['https://abc.supabase.co@evil.example/storage/v1/object/public/x.jpg', null],
    // own origin but not public storage
    ['https://abc.supabase.co/rest/v1/trips', null],
    ['https://abc.supabase.co/storage/v1/object/public/../../auth/v1/x', null],
    ['http://abc.supabase.co/storage/v1/object/public/clothes/x.jpg', null],
    // only absolute /trips/ paths, no relative or other absolute paths
    ['trips/x.webp', null],
    ['/other/x.webp', null],
    ['/trips/../secret.webp', null],
    ['http://example.com/x.jpg', null],
    ['javascript:alert(1)', null],
    [' JavaScript:alert(1)', null],
    ['//evil.example/x.jpg', null],
    ['/\\evil.example/x.jpg', null],
    ['data:image/png;base64,AAAA', null],
    ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA', true],
    ['data:text/html;base64,PHNjcmlwdD4=', null, true],
    ['https://abc.supabase.co/storage/v1/object/public/a b.jpg', null],
    ['', null],
  ])('%j', (src, want, allowData) => {
    expect(safePhotoSrc(src, { origin: ORIGIN, ...(allowData ? { allowData } : {}) })).toBe(want)
  })

  it('no project origin (demo mode): no remote https photo is accepted', () => {
    expect(safePhotoSrc(OWN, { origin: null })).toBeNull()
    expect(safePhotoSrc('/trips/a.webp', { origin: null })).toBe('/trips/a.webp')
  })
})

describe('normalizeDocReport', () => {
  it('a clean doc drops nothing', () => {
    expect(normalizeDocReport(doc())).toEqual({ doc: doc(), dropped: 0 })
  })
  it('counts unsafe photos, non-object rows and unknown keys', () => {
    const raw = doc({ days: [day({ photos: [{ src: '/trips/a.webp', caption: '' }, { src: 'https://evil.example/x.jpg', caption: '' }] })] })
    ;(raw.days[0] as unknown as Record<string, unknown>).mystery = 1
    ;(raw.days as unknown[]).push('junk')
    expect(normalizeDocReport(raw, { origin: 'https://abc.supabase.co' })?.dropped).toBe(3)
  })
  it('null for a non-doc', () => {
    expect(normalizeDocReport({})).toBeNull()
  })
})

describe('normalizeDoc', () => {
  it.each([['null', null], ['string', 'x'], ['array', []], ['no phrases', { days: [] }], ['days not array', { days: {}, phrases: [] }]])('rejects %s', (_n, v) => {
    expect(normalizeDoc(v)).toBeNull()
  })

  it('keeps a clean doc as it is', () => {
    expect(normalizeDoc(doc())).toEqual(doc())
  })

  it('coerces wrong field types and drops non-object entries', () => {
    const raw = {
      days: [
        null, 'x',
        { label: 5, title: null, accent: 'red', date: '13/01/2027', tz: '8', city: 7,
          items: [{ time: 930, title: ['x'], zh: ['你好', 3], tags: [{ kind: 'boom', text: 'ok' }, 'bad'], minor: 'yes', tz: 'x' }, 4],
          cards: 'nope', photos: [{ src: '/trips/a.webp' }, { src: 'javascript:alert(1)', caption: 'x' }] },
      ],
      phrases: [{ section: 1, items: [{ meaning: 'a', zh: 'b' }, null], grid: 'yes', note: 3 }, 'x'],
    }
    expect(normalizeDoc(raw)).toEqual({
      days: [{
        label: '', title: '', transport: '', accent: '#1F3A5F',
        items: [{ time: '', title: '', body: '', zh: ['你好'], tags: [{ kind: 'est', text: 'ok' }], minor: false }],
        cards: [], photos: [{ src: '/trips/a.webp', caption: '' }],
      }],
      phrases: [{ section: '', items: [{ meaning: 'a', zh: 'b', pinyin: '', read: '' }] }],
    })
  })

  it('does not keep unknown keys (e.g. editor ids)', () => {
    const raw = doc() as unknown as { days: Record<string, unknown>[]; extra?: number }
    raw.days[0].id = 'd1'
    raw.extra = 1
    const n = normalizeDoc(raw)!
    expect('id' in n.days[0]).toBe(false)
    expect('extra' in n).toBe(false)
  })

  it('keeps grid/note on phrase sections only when they are set', () => {
    const n = normalizeDoc(doc({ phrases: [{ section: 'เลข', grid: true, note: 'tip', items: [] }, { section: 'x', items: [] }] }))!
    expect(n.phrases[0]).toEqual({ section: 'เลข', grid: true, note: 'tip', items: [] })
    expect(Object.keys(n.phrases[1]).sort()).toEqual(['items', 'section'])
  })

  // AC-38 / AC-39: everything stored is untrusted
  describe('XSS fixtures are neutralized', () => {
    const evil = doc({
      days: [day({
        accent: '#000;background:url(javascript:alert(1))',
        items: [item({
          title: '<script>alert(1)</script>ตลาด',
          body: '<img src=x onerror="alert(1)"><b onclick="x()">b</b><span class="zh evil">中</span><a href="javascript:alert(1)">x</a>',
          tags: [{ kind: 'ok" onmouseover="alert(1)', text: '<b>x</b>' }],
        })],
        cards: [{ title: 'c', body: '<iframe src="javascript:alert(1)"></iframe><span class="tag tag-chk">ok</span>', zh: [] }],
        photos: [{ src: 'javascript:alert(1)', caption: 'a' }, { src: 'data:image/svg+xml,<svg onload=alert(1)>', caption: 'b' }],
      })],
    })
    const n = normalizeDoc(evil)!
    const d = n.days[0]
    const html = [d.items[0].title, d.items[0].body, d.cards[0].body].join('\n')

    it('no live tag other than the allow-list survives', () => {
      const tags = [...html.matchAll(/<\/?([a-z]+)[^>]*>/g)].map((m) => m[0])
      for (const t of tags) expect(t).toMatch(/^<\/?(b|br\/|ul|li|span)>$|^<span class="(zh|mono|tag tag-(chk|est|ok|nav))">$/)
      expect(html).not.toMatch(/<script|<img|<iframe|<a /i)
      expect(html).toContain('&lt;script&gt;')
      expect(html).toContain('<span class="tag tag-chk">ok</span>')
    })

    it('unknown span class and attributes are shown as text, not applied', () => {
      expect(d.items[0].body).not.toContain('<span class="zh evil">')
      expect(d.items[0].body).not.toMatch(/<b [^>]*>/)
    })

    it('accent, tag kind and photo src fall back to safe values', () => {
      expect(d.accent).toBe('#1F3A5F')
      expect(d.items[0].tags[0].kind).toBe('est')
      expect(d.photos).toEqual([])
    })

    it('data: photos are only kept in demo mode, and only images', () => {
      const withData = doc({ days: [day({ photos: [{ src: 'data:image/jpeg;base64,AAAA', caption: '' }] })] })
      expect(normalizeDoc(withData)!.days[0].photos).toEqual([])
      expect(normalizeDoc(withData, { allowData: true })!.days[0].photos).toHaveLength(1)
    })
  })
})

describe('validateDoc', () => {
  it('a clean doc and the bundled plan have no errors', () => {
    expect(validateDoc(doc())).toEqual([])
    expect(validateDoc(materializeDoc(qingdao))).toEqual([])
  })

  it.each<[string, GuideDoc, string, string]>([
    ['day label', doc({ days: [day({ label: ' ' })] }), 'days[0].label', 'ใส่ชื่อวัน'],
    ['day title', doc({ days: [day({ title: '' })] }), 'days[0].title', 'ใส่หัวข้อวัน'],
    ['day date', doc({ days: [day({ date: '13/01/2027' })] }), 'days[0].date', 'วันที่ต้องเป็น YYYY-MM-DD'],
    ['impossible date', doc({ days: [day({ date: '2027-02-30' })] }), 'days[0].date', 'วันที่ต้องเป็น YYYY-MM-DD'],
    ['day tz', doc({ days: [day({ tz: '8' })] }), 'days[0].tz', 'เขตเวลาต้องเป็น +HH:MM'],
    ['item title', doc({ days: [day({ items: [item({ title: '<b> </b>' })] })] }), 'days[0].items[0].title', 'ใส่ชื่อรายการ'],
    ['item time', doc({ days: [day({ items: [item({ time: 'เช้า' })] })] }), 'days[0].items[0].time', 'เวลาต้องเป็น HH:MM หรือเว้นว่าง'],
    ['item tz', doc({ days: [day({ items: [item({ tz: '+7' })] })] }), 'days[0].items[0].tz', 'เขตเวลาต้องเป็น +HH:MM'],
    ['section', doc({ phrases: [{ section: '', items: [] }] }), 'phrases[0].section', 'ใส่ชื่อหมวด'],
    ['meaning', doc({ phrases: [{ section: 'a', items: [{ meaning: '', zh: '你', pinyin: '', read: '' }] }] }), 'phrases[0].items[0].meaning', 'ใส่ความหมาย'],
    ['zh', doc({ phrases: [{ section: 'a', items: [{ meaning: 'a', zh: ' ', pinyin: '', read: '' }] }] }), 'phrases[0].items[0].zh', 'ใส่ภาษาจีน'],
  ])('%s', (_n, d, path, msg) => {
    expect(validateDoc(d)).toEqual([{ path, msg }])
  })

  it('missing date/tz is allowed (optional)', () => {
    expect(validateDoc(doc({ days: [day({ date: undefined, tz: undefined })] }))).toEqual([])
  })

  it('too big', () => {
    const big = doc({ days: [day({ items: [item({ body: 'x'.repeat(DOC_MAX_BYTES) })] })] })
    expect(validateDoc(big)).toEqual([{ path: '', msg: 'แผนใหญ่เกินไป' }])
  })
})

describe('docBytes', () => {
  it('counts UTF-8 bytes of the JSON', () => {
    const d = doc()
    expect(docBytes(d)).toBe(new TextEncoder().encode(JSON.stringify(d)).length)
    expect(docBytes({ days: [], phrases: [] })).toBe(24)
  })
})
