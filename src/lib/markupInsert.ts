/**
 * Chip buttons in MarkupField insert the editor markup understood by `fromMarkup` (lib/richText.ts)
 * at the textarea cursor. Pure so it can be tested without a DOM.
 */

export const MARKUP_KINDS = ['bold', 'zh', 'chk', 'est', 'ok', 'nav', 'mono', 'list'] as const
export type MarkupKind = (typeof MARKUP_KINDS)[number]

const clamp = (n: number, max: number) => Math.min(Math.max(0, Number.isFinite(n) ? Math.trunc(n) : 0), max)

/**
 * Insert markup for `kind` at [selStart, selEnd) of `text`.
 * - inline kinds wrap the selection (`**sel**`, `{zh:sel}`); with no selection the cursor lands inside the empty marker.
 * - `list` prefixes every line touched by the selection with "- " (lines that already are bullets stay as they are).
 * Returns the new text and where the cursor should go.
 */
export function insertAtCursor(text: string, selStart: number, selEnd: number, kind: MarkupKind): { text: string; cursor: number } {
  let s = clamp(selStart, text.length)
  let e = clamp(selEnd, text.length)
  if (s > e) [s, e] = [e, s]

  if (kind === 'list') return insertList(text, s, e)

  // characters that would end the marker early are dropped from the wrapped text
  const sel = text.slice(s, e).replace(kind === 'bold' ? /\*/g : /[{}]/g, '')
  const open = kind === 'bold' ? '**' : `{${kind}:`
  const close = kind === 'bold' ? '**' : '}'
  const out = text.slice(0, s) + open + sel + close + text.slice(e)
  const cursor = s + open.length + sel.length + (sel ? close.length : 0)
  return { text: out, cursor }
}

function insertList(text: string, s: number, e: number): { text: string; cursor: number } {
  const first = s === 0 ? 0 : text.lastIndexOf('\n', s - 1) + 1
  // a non-empty selection that ends right at the start of a line does not include that line
  const lastPos = e > s && text[e - 1] === '\n' ? e - 1 : e
  let out = text.slice(0, first)
  let cursor = e
  let pos = first
  while (true) {
    const nl = text.indexOf('\n', pos)
    const lineEnd = nl < 0 ? text.length : nl
    const line = text.slice(pos, lineEnd)
    if (!line.startsWith('- ')) {
      out += '- '
      if (pos <= e) cursor += 2
    }
    out += line
    if (nl < 0 || nl >= lastPos) {
      out += text.slice(lineEnd)
      break
    }
    out += '\n'
    pos = nl + 1
  }
  return { text: out, cursor }
}
