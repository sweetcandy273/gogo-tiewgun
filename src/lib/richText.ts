/**
 * Plan text is stored as a small, fixed subset of HTML so it can be edited on the web and still
 * rendered with v-html without trusting the stored string:
 *   <b> <br/> <ul> <li> and <span class="zh|mono|tag tag-chk|tag tag-est|tag tag-ok|tag tag-nav">
 * `sanitizeRich` rebuilds any input from that allow-list only (anything else becomes visible text),
 * `toMarkup` / `fromMarkup` convert it to a plain-text form that is comfortable to type on a phone:
 *   **bold**   {zh:中文}   {chk:ต้องเช็ก}   {est:…}   {ok:…}   {nav:…}   {mono:…}
 *   a new line is a line break, and lines starting with "- " form a bullet list.
 */

const SPAN_CLASS = {
  zh: 'zh',
  mono: 'mono',
  chk: 'tag tag-chk',
  est: 'tag tag-est',
  ok: 'tag tag-ok',
  nav: 'tag tag-nav',
} as const
type SpanKind = keyof typeof SPAN_CLASS
const KIND_BY_CLASS = new Map<string, SpanKind>(
  (Object.keys(SPAN_CLASS) as SpanKind[]).map((k) => [SPAN_CLASS[k], k]),
)

const ENTITY = /^&(?:amp|lt|gt|quot|#39);/

export function escapeText(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '&') out += ENTITY.test(s.slice(i, i + 6)) ? '&' : '&amp;'
    else if (c === '<') out += '&lt;'
    else if (c === '>') out += '&gt;'
    else if (c === '"') out += '&quot;'
    else if (c === "'") out += '&#39;'
    else out += c
  }
  return out
}

type Open = 'b' | 'span' | 'ul' | 'li'

/** Rebuild `html` from the allow-list only; unknown tags / attributes are shown as text, never run. */
export function sanitizeRich(html: string): string {
  let out = ''
  const stack: Open[] = []
  const closeTag = (t: Open) => {
    const at = stack.lastIndexOf(t)
    if (at < 0) return // stray closer: drop it
    while (stack.length > at) out += `</${stack.pop() as Open}>`
  }
  let last = 0
  const re = /<[^<>]*>/g
  for (let m = re.exec(html); m; m = re.exec(html)) {
    out += escapeText(html.slice(last, m.index))
    last = m.index + m[0].length
    const tag = m[0].toLowerCase().replace(/\s+/g, ' ')
    const span = /^<span class="([^"]*)">$/.exec(tag)
    if (tag === '<b>') { stack.push('b'); out += '<b>' }
    else if (tag === '</b>') closeTag('b')
    else if (tag === '<br>' || tag === '<br/>' || tag === '<br />') out += '<br/>'
    else if (tag === '<ul>') { stack.push('ul'); out += '<ul>' }
    else if (tag === '</ul>') closeTag('ul')
    else if (tag === '<li>') { stack.push('li'); out += '<li>' }
    else if (tag === '</li>') closeTag('li')
    else if (tag === '</span>') closeTag('span')
    else if (span && KIND_BY_CLASS.has(span[1])) { stack.push('span'); out += `<span class="${span[1]}">` }
    else out += escapeText(m[0]) // anything else is plain text
  }
  out += escapeText(html.slice(last))
  while (stack.length) out += `</${stack.pop() as Open}>`
  // whitespace between list items carries no meaning; drop it so the form is canonical
  return out.replace(/<\/li>\s+<li>/g, '</li><li>').replace(/<ul>\s+<li>/g, '<ul><li>').replace(/<\/li>\s+<\/ul>/g, '</li></ul>')
}

/** Plain text for display (now card, titles): tags removed, entities decoded. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Stored HTML → the text shown in the editor. */
export function toMarkup(html: string): string {
  let s = sanitizeRich(html)
  // lists first: <ul><li>a</li> <li>b</li></ul> → "\n- a\n- b\n"
  s = s.replace(/<ul>([\s\S]*?)<\/ul>/g, (_m, inner: string) => {
    const items = [...inner.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => `- ${x[1].replace(/<br\/>/g, ' ')}`)
    return `\n${items.join('\n')}\n`
  })
  s = s.replace(/<br\/>/g, '\n')
  // spans (non-nested by construction in our data; run until stable so nesting inside <b> works)
  for (let guard = 0; guard < 8 && /<span class="/.test(s); guard++) {
    s = s.replace(/<span class="([^"]*)">([^<]*)<\/span>/g, (_m, cls: string, inner: string) => `{${KIND_BY_CLASS.get(cls) ?? 'zh'}:${inner}}`)
  }
  s = s.replace(/<b>([\s\S]*?)<\/b>/g, '**$1**')
  // decode entities last so "&lt;" typed by a person stays visible text
  s = s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  return s.replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n')
}

/** Editor text → stored (safe) HTML. */
export function fromMarkup(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '').split('\n')
  const inline = (line: string): string => {
    let h = escapeText(line.replace(/&amp;/g, '&')) // typed "&" is a literal &
    h = h.replace(/\{(zh|mono|chk|est|ok|nav):([^{}]*)\}/g, (_m, k: SpanKind, inner: string) => `<span class="${SPAN_CLASS[k]}">${inner}</span>`)
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    return h
  }
  let out = ''
  let list: string[] = []
  let sawText = false
  let afterList = false
  const flush = () => {
    if (list.length) { out += `<ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul>`; list = []; sawText = true; afterList = true }
  }
  for (const line of lines) {
    const li = /^- (.*)$/.exec(line)
    if (li) { list.push(inline(li[1])); continue }
    flush()
    if (sawText && !afterList) out += '<br/>'
    out += inline(line)
    sawText = true
    afterList = false
  }
  flush()
  return sanitizeRich(out)
}
