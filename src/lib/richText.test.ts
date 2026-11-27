import { describe, expect, it } from 'vitest'
import { fromMarkup, plainText, sanitizeRich, toMarkup } from './richText'
import guide from '../trips/qingdao-2027/guide.json'

describe('sanitizeRich', () => {
  it.each([
    ['plain text', 'สวัสดี', 'สวัสดี'],
    ['bold + zh chip', '<b>x</b> <span class="zh">便利店</span>', '<b>x</b> <span class="zh">便利店</span>'],
    ['canonical br', 'a<br>b<br />c', 'a<br/>b<br/>c'],
    ['tag chip', '<span class="tag tag-chk">ต้องเช็ก</span>', '<span class="tag tag-chk">ต้องเช็ก</span>'],
    ['script becomes text', '<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
    ['img onerror becomes text', '<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert(1)&gt;'],
    ['span with other class', '<span class="evil">x</span>', '&lt;span class=&quot;evil&quot;&gt;x</span>'.replace('</span>', '')],
    ['span with extra attribute', '<span class="zh" onclick="x()">y</span>', '&lt;span class=&quot;zh&quot; onclick=&quot;x()&quot;&gt;y'],
    ['link is text', '<a href="javascript:alert(1)">x</a>', '&lt;a href=&quot;javascript:alert(1)&quot;&gt;x&lt;/a&gt;'],
    ['stray closer dropped', 'a</b>b', 'ab'],
    ['unclosed tags are closed', '<b>a<span class="zh">b', '<b>a<span class="zh">b</span></b>'],
    ['bare ampersand', 'A & B', 'A &amp; B'],
    ['existing entity kept', 'A &amp; B', 'A &amp; B'],
    ['lone angle bracket', '1 < 2', '1 &lt; 2'],
  ])('%s', (_n, input, want) => {
    expect(sanitizeRich(input)).toBe(want)
  })
})

describe('markup round trip', () => {
  it.each([
    ['bold', '**ชัวร์สุด**', '<b>ชัวร์สุด</b>'],
    ['zh', 'ค้น {zh:便利店} ใกล้โรงแรม', 'ค้น <span class="zh">便利店</span> ใกล้โรงแรม'],
    ['tag', 'ใช่ {chk:ต้องเช็ก}', 'ใช่ <span class="tag tag-chk">ต้องเช็ก</span>'],
    ['line break', 'บรรทัด 1\nบรรทัด 2', 'บรรทัด 1<br/>บรรทัด 2'],
    ['bullets', '- ข้อ 1\n- ข้อ 2', '<ul><li>ข้อ 1</li><li>ข้อ 2</li></ul>'],
    ['bold wrapping zh', '**{zh:机场北}**', '<b><span class="zh">机场北</span></b>'],
    ['html typed by a person stays text', '<script>x</script>', '&lt;script&gt;x&lt;/script&gt;'],
    ['ampersand', 'A & B', 'A &amp; B'],
  ])('%s', (_n, markup, html) => {
    expect(fromMarkup(markup)).toBe(html)
    expect(toMarkup(html)).toBe(markup)
  })

  it('round-trips every text in the bundled guide', () => {
    const texts: string[] = []
    for (const d of guide.days) {
      for (const it of d.items) texts.push(it.title, it.body)
      for (const c of d.cards) texts.push(c.body)
    }
    expect(texts.length).toBeGreaterThan(50)
    const bad = texts.filter((t) => fromMarkup(toMarkup(t)) !== sanitizeRich(t))
    expect(bad).toEqual([])
  })
})

describe('plainText', () => {
  it('strips tags and decodes entities', () => {
    expect(plainText('<b>a</b> &amp; <span class="zh">b</span>')).toBe('a & b')
  })
})
