import { describe, expect, it } from 'vitest'
import { FOCUSABLE, escapeTarget, initialFocus, trapTarget } from './sheetFocus'

const f = (name: string) => ({ name, focus() {} })
type F = ReturnType<typeof f>

function sheet(field: F | null, all: F[]) {
  const self = f('sheet')
  return Object.assign(self, {
    querySelector: (sel: string) => (sel.includes('textarea') ? field : null),
    querySelectorAll: (sel: string) => (sel === FOCUSABLE ? all : []),
    setAttribute() {}, hasAttribute: () => true, addEventListener() {}, removeEventListener() {},
  })
}

describe('initialFocus', () => {
  it('prefers the first field over the close button', () => {
    const input = f('input')
    expect(initialFocus(sheet(input, [f('close'), input]))).toBe(input)
  })
  it('falls back to the first focusable (confirm sheets have only buttons)', () => {
    const close = f('close')
    expect(initialFocus(sheet(null, [close, f('ok')]))).toBe(close)
  })
  it('falls back to the sheet itself', () => {
    const s = sheet(null, [])
    expect(initialFocus(s)).toBe(s)
  })
})

describe('trapTarget', () => {
  const [a, b, c] = [f('a'), f('b'), f('c')]
  it.each([
    ['Tab on the last wraps to the first', c, false, a],
    ['Shift+Tab on the first wraps to the last', a, true, c],
    ['Tab in the middle is left to the browser', b, false, null],
    ['Shift+Tab in the middle is left to the browser', b, true, null],
    ['focus outside the sheet goes to the last on Shift+Tab', f('outside'), true, c],
  ])('%s', (_n, active, shift, want) => {
    expect(trapTarget([a, b, c], active, shift)).toBe(want)
  })
  it('nothing focusable: nothing to trap', () => {
    expect(trapTarget([], a, false)).toBeNull()
  })
})

describe('escapeTarget (stacked sheets)', () => {
  const sh = (inside: unknown[]) => ({ contains: (n: unknown) => inside.includes(n) })
  it('no sheets → null', () => expect(escapeTarget([], 'x')).toBeNull())
  it('focus already inside the top sheet → null (its own handler closes it)', () => {
    const top = sh(['a'])
    expect(escapeTarget([sh(['b']), top], 'a')).toBeNull()
  })
  it('focus left in a lower sheet or on the body → the top sheet only', () => {
    const low = sh(['b'])
    const top = sh(['a'])
    expect(escapeTarget([low, top], 'b')).toBe(top)
    expect(escapeTarget([low, top], 'body')).toBe(top)
  })
})
