import { parseLength } from './dimensions.mjs'
import { validHeight } from './heights.mjs'

// Only rack heights accept intervals. Never teach the floor-scale or AP
// height parser to read a pair of dimensions as a length.
export function rackRange(value) {
  if (typeof value !== 'string' || value.length > 64) return
  const s = value.trim().toLowerCase().replace(/[−–—]/g, '-').replace(/[′’]/g, "'")
    .replace(/\s+(?:tall|high|a\.?f\.?f\.?)\.?$/i, '').trim()
  const single = parseLength(s)
  if (validHeight(single, true)) return { low: single, high: single }
  for (const sep of s.matchAll(/-|\bto\b/g)) {
    let a = s.slice(0, sep.index).trim()
    const b = s.slice(sep.index + sep[0].length).trim()
    // 24-26 ft shares its final unit. 24'-6" is a single dimension and
    // 24'-15" must never be repaired into a plausible range.
    const shared = b.match(/^\d+(?:\.\d+)?\s*(ft\.?|feet|foot|'|in\.?|inch(?:es)?|["″]|m|metres?|meters?|cm|mm)$/)
    if (/^\d+(?:\.\d+)?$/.test(a) && shared) a += ' ' + shared[1]
    if (a.endsWith("'") && /^\d+(\.\d+)?\s*["″]$/.test(b)) continue
    const low = parseLength(a), high = parseLength(b)
    if (validHeight(low, true) && validHeight(high, true) && low < high)
      return { low, high }
  }
}

const kinds = ['pallet', 'shelf', 'tunnel', 'rack']
export function validLegend(items) {
  return Array.isArray(items) && items.length > 0 && items.length <= 48 && items.every(e =>
    e && kinds.includes(e.kind) && ['PDF', 'OCR', 'AI', 'Review'].includes(e.source) &&
    validHeight(e.low, true) && validHeight(e.high, true) && e.low <= e.high)
}

export function mergeLegends(...sources) {
  const entries = []
  for (const item of sources.flat()) {
    if (!item) continue
    const same = e => Math.abs(e.high - item.high) < 0.001 && Math.abs(e.low - item.low) < 0.001
    if (entries.some(e => same(e) && (e.kind === item.kind || item.kind === 'rack'))) continue
    const index = entries.findIndex(e => same(e) && e.kind === 'rack')
    if (index >= 0) entries[index] = item
    else entries.push(item)
  }
  return entries.sort((a, b) => b.high - a.high || a.low - b.low).slice(0, 48)
}

// Require an explicit rack and height context. A bay length, pallet size,
// clearance, load, beam, aisle or floor dimension is not a rack height.
function label(text, source) {
  if (text.length > 120) return
  const s = text.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[- ]rack/g, ' rack')
  const m = s.match(/^(?:typical )?(?:(pallet|shelf|shelving|storage) )?(racks?|racking|shelving)\b(?: (?:height|ht\.?|top))?(?:\s*[:=]\s*|\s+)(.+?)(?: (forklift tunnel))?$/)
  if (!m) return
  const range = rackRange(m[3])
  if (!range) return
  if (!/\b(?:tall|high|height|ht|top)\b/.test(s) && !/[:=]/.test(s) && range.low === range.high) return
  const kind = m[4] ? 'tunnel' : m[1] === 'pallet' ? 'pallet' : /shelf|shelving/.test(s) ? 'shelf' : 'rack'
  // A single generic label may describe just one detail. Leave those to
  // the existing scoped upright / typical-height validation.
  if (kind === 'rack' && range.low === range.high && !/\b(tall|high)\b/.test(s)) return
  return { ...range, kind, source }
}

// Reuse explicit legend statements in pre-upgrade AI checks. Do not
// interpret instructions, open questions, or general site notes as heights.
export function reviewLegend(checks) {
  const found = []
  for (const check of checks || []) {
    if (typeof check !== 'string') continue
    for (const sentence of check.split(/[.!?;]\s+/)) {
      const m = sentence.trim().match(/^(?:the )?(?:(pallet|shelf|forklift tunnel)[- ])?rack(?:ing)? legend (?:gives|lists|shows|states|reads|specifies)\s+([^,;]+?)(?:,\s*not an? AP (?:mounting )?height)?\.?$/i)
      if (!m) continue
      const range = rackRange(m[2])
      const kind = m[1]?.toLowerCase() || 'rack'
      if (range) found.push({ ...range, kind: kind === 'forklift tunnel' ? 'tunnel' : kind, source: 'Review' })
    }
  }
  return mergeLegends(found)
}

// Express horizontal PDF text and OCR words in a common top-to-bottom
// coordinate system. Adjacent legend columns are independent even if the
// PDF or OCR engine emitted all the headings before any of their values.
function positioned(item) {
  if (!item.str?.trim()) return
  if (item.bbox) {
    if (!(item.confidence >= 80)) return
    const { x0, x1, y0, y1 } = item.bbox
    return { x: x0, end: x1, y: (y0 + y1) / 2, h: y1 - y0, item }
  }
  const [u, v, , , x, y] = item.transform || []
  if (u > 0 && Math.abs(v) < 0.05 * u && item.width > 0)
    return { x, end: x + item.width, y: -y, h: u, item }
}
function grouped(items) {
  const words = items.map(positioned).filter(Boolean).sort((a, b) => a.y - b.y || a.x - b.x)
  const rows = []
  for (const w of words) {
    const row = rows.at(-1)
    if (row && Math.abs(row[0].y - w.y) <= 0.4 * Math.min(w.h, row[0].h)) row.push(w)
    else rows.push([w])
  }
  const blocks = []
  for (const row of rows) {
    let block
    for (const w of row.sort((a, b) => a.x - b.x)) {
      if (!block || w.x - block.end > Math.max(w.h, block.h) * 1.2) {
        block = { ...w, words: [] }
        blocks.push(block)
      }
      block.end = w.end
      block.words.push(w.item)
    }
  }
  for (const b of blocks) b.text = b.words.map(i => i.str.trim()).join(' ')
  return blocks
}

export function readRackLegend(items, source, exclude = new Set()) {
  const entries = []
  function add(text, parts) {
    const entry = label(text, source)
    if (!entry) return
    entries.push(entry)
    for (const item of parts) exclude.add(item)
  }
  for (const item of items)
    if (item.str && !positioned(item) && !item.bbox) add(item.str, [item])
  const blocks = grouped(items)
  const heads = blocks.filter(b => /^(?:pallet|shelf|shelving|storage|(?:pallet |shelf )?rack(?:s|ing)?(?: height)?|forklift tunnel)$/i.test(b.text))
  for (const b of blocks) {
    if (!/\d/.test(b.text)) continue
    add(b.text, b.words)
    if (!rackRange(b.text) || heads.length > 500) continue
    const adjacent = (base, dir) => heads.filter(q => {
      const dy = (q.y - base.y) * dir
      const h = Math.max(q.h, base.h)
      return dy > 0.45 * h && dy <= 2.1 * h &&
        Math.abs(q.x + q.end - base.x - base.end) < 2.5 * h
    }).sort((a, c) => (a.y - c.y) * dir)[0]
    const head = adjacent(b, -1)
    if (!head || !/rack|shelving/i.test(head.text)) continue
    const type = adjacent(head, -1), below = adjacent(b, 1)
    const parts = [type && /^(pallet|shelf|storage)$/i.test(type.text) && type, head, b,
      below && /^forklift tunnel$/i.test(below.text) && below].filter(Boolean)
    add(parts.map(t => t.text).join(' '), parts.flatMap(t => t.words))
  }
  return mergeLegends(entries)
}
