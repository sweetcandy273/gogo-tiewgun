import { describe, expect, it } from 'vitest'
import { insertAtCursor, MARKUP_KINDS, type MarkupKind } from './markupInsert'
import { fromMarkup } from './richText'

describe('insertAtCursor: wrap kinds', () => {
  const cases: { name: string; text: string; s: number; e: number; kind: MarkupKind; want: string; cursor: number }[] = [
    { name: 'bold empty selection puts cursor inside', text: 'ab', s: 1, e: 1, kind: 'bold', want: 'a****b', cursor: 3 },
    { name: 'bold wraps selection, cursor after', text: 'hello world', s: 6, e: 11, kind: 'bold', want: 'hello **world**', cursor: 15 },
    { name: 'zh empty at end', text: 'ไป ', s: 3, e: 3, kind: 'zh', want: 'ไป {zh:}', cursor: 7 },
    { name: 'zh wraps selection', text: 'ไป 栈桥', s: 3, e: 5, kind: 'zh', want: 'ไป {zh:栈桥}', cursor: 10 },
    { name: 'chk', text: '', s: 0, e: 0, kind: 'chk', want: '{chk:}', cursor: 5 },
    { name: 'est wraps', text: '50฿', s: 0, e: 3, kind: 'est', want: '{est:50฿}', cursor: 9 },
    { name: 'ok', text: 'x', s: 1, e: 1, kind: 'ok', want: 'x{ok:}', cursor: 5 },
    { name: 'nav', text: 'x', s: 0, e: 0, kind: 'nav', want: '{nav:}x', cursor: 5 },
    { name: 'mono', text: '1234', s: 0, e: 4, kind: 'mono', want: '{mono:1234}', cursor: 11 },
    { name: 'braces in selection are dropped (would break the span)', text: 'a{b}c', s: 0, e: 5, kind: 'zh', want: '{zh:abc}', cursor: 8 },
    { name: 'stars in selection are dropped for bold', text: 'a*b', s: 0, e: 3, kind: 'bold', want: '**ab**', cursor: 6 },
    { name: 'reversed selection is normalized', text: 'hello', s: 5, e: 0, kind: 'bold', want: '**hello**', cursor: 9 },
    { name: 'out of range indices are clamped', text: 'hi', s: -3, e: 99, kind: 'bold', want: '**hi**', cursor: 6 },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(insertAtCursor(c.text, c.s, c.e, c.kind)).toEqual({ text: c.want, cursor: c.cursor })
    })
  }
})

describe('insertAtCursor: list', () => {
  it('empty text becomes "- "', () => {
    expect(insertAtCursor('', 0, 0, 'list')).toEqual({ text: '- ', cursor: 2 })
  })
  it('prefixes the current line, cursor keeps its place in the line', () => {
    expect(insertAtCursor('a\nbcd', 3, 3, 'list')).toEqual({ text: 'a\n- bcd', cursor: 5 })
  })
  it('prefixes each selected line', () => {
    expect(insertAtCursor('x\ny\nz', 0, 3, 'list')).toEqual({ text: '- x\n- y\nz', cursor: 7 })
  })
  it('cursor at 0 before a leading newline prefixes the first (empty) line', () => {
    expect(insertAtCursor('\nb', 0, 0, 'list')).toEqual({ text: '- \nb', cursor: 2 })
  })
  it('line that already is a bullet is left alone', () => {
    expect(insertAtCursor('- a', 3, 3, 'list')).toEqual({ text: '- a', cursor: 3 })
  })
  it('selection ending right after a newline does not touch the next line', () => {
    expect(insertAtCursor('a\nb', 0, 2, 'list')).toEqual({ text: '- a\nb', cursor: 4 })
  })
})

describe('insertAtCursor output round-trips through fromMarkup', () => {
  it.each(MARKUP_KINDS.filter((k) => k !== 'list'))('%s with text produces the allow-listed tag', (kind) => {
    const r = insertAtCursor('x', 0, 1, kind)
    const html = fromMarkup(r.text)
    expect(html).not.toContain('{')
    expect(html).toMatch(kind === 'bold' ? /^<b>x<\/b>$/ : /^<span class="[a-z -]+">x<\/span>$/)
  })
  it('list produces <ul><li>', () => {
    expect(fromMarkup(insertAtCursor('a\nb', 0, 3, 'list').text)).toBe('<ul><li>a</li><li>b</li></ul>')
  })
})
