import { parseLength } from './dimensions.mjs'
import { validHeight, readingKeys } from './heights.mjs'
import { readRackLegend, validLegend } from './rack-legend.mjs'

// Keep structured evidence from explicit height callouts. Never use a height
// as a floor dimension or save the title block and unrelated text.
function callout(text) {
  const line = text.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/\b(?:typical|typ\.?|all racks)\s+/g, 'typical ')
    .replace(/\s+(?:a\.?f\.?f\.?|\(?typ(?:ical)?\.?\)?)$/i, '')
  const general = /^typical /.test(line) || /\btyp(?:ical)?\b|\ball racks\b/i.test(text)
  const phrase = line.replace(/^typical /, '')
  const subject = /^(?:(?:pallet )?rack(?:ing)?(?: upright)?|upright|top of (?:rack|storage)|t\.?o\.? (?:rack|storage))$/
  const label = phrase.match(/^(.+?)\s*(?:[:=]| - )\s*(.+)$/)
  const choices = label ? [[label[1], label[2]], [label[2], label[1]]] : []
  for (const match of phrase.matchAll(/\s+/g)) {
    const left = phrase.slice(0, match.index), right = phrase.slice(match.index + 1)
    choices.push([left, right], [right, left])
  }
  for (const [name, length] of choices) {
    const m = parseLength(length)
    if (!m) continue
    if (/^(?:pallet )?load(?: height)?$/.test(name) && validHeight(m, true))
      return { key: 'load', m }
    if (/^(?:t\.?o\.?b\.?|top of beam)$/.test(name) && validHeight(m, true))
      return { key: 'beam', m }
    const normalized = name.replace(/\s+(?:height|ht\.?|high)$/, '').replace(/^height of /, '')
    if (subject.test(normalized) && validHeight(m, true) &&
        (name !== normalized || /^(top of |t\.?o\.? )/.test(name))) {
      return { key: 'rack', m, general, upright: normalized.includes('upright') }
    }
    const area = normalized.match(/^(warehouse|office) (ceiling|clear|clear ceiling|(?:wi-?fi )?(?:ap|access point)(?: mount(?:ing)?)?)$/)
    if (area && validHeight(m)) {
      return { key: area[1] + (/ceiling|clear/.test(area[2]) ? 'Ceiling' : 'Mount'), m }
    }
  }
}

// PDF writers may split a rotated callout into several text objects. Only
// join adjacent fragments on the same baseline in the same reading direction.
function lines(items) {
  const result = []
  let last
  for (const item of items) {
    if (!item.str?.trim()) {
      if (item.hasEOL) last = null
      continue
    }
    const text = item.str.trim()
    const [u, v, , , x, y] = item.transform || []
    const size = Math.hypot(u, v)
    const dx = u / size, dy = v / size
    if (last && last.dx * dx + last.dy * dy > 0.99 &&
        Math.abs((x - last.x) * dy - (y - last.y) * dx) < size * 0.25 &&
        Math.hypot(x - last.x, y - last.y) < size * 0.85 && result.at(-1).text.length + text.length < 100) {
      result.at(-1).text += ' ' + text
      result.at(-1).parts.push(item)
    } else result.push({ text, parts: [item] })
    last = !item.hasEOL && size && item.width ? { x: x + item.width * dx, y: y + item.width * dy, dx, dy } : null
  }
  return result
}

// Some CAD sheets print the dimension directly above a centered T.O.B.
// marker. Require physical alignment as well as consecutive text objects.
function beamPair(above, below) {
  if (!above || !/^t\.?o\.?b\.?$/i.test(below.text) || !parseLength(above.text) ||
      above.parts.length !== 1 || below.parts.length !== 1) return false
  const a = above.parts[0], b = below.parts[0]
  const [u, v, , , x, y] = a.transform || []
  const [s, t, , , bx, by] = b.transform || []
  return u > 0 && Math.abs(v) < u * 0.05 && Math.abs(t) < s * 0.05 &&
    Math.abs(u - s) < u * 0.25 && y - by > u * 0.6 && y - by < u * 1.8 &&
    Math.abs(x + a.width / 2 - bx - b.width / 2) < u * 0.6
}

export function readSheetHeights(items, source = 'PDF', exclude = new Set(), words = items) {
  const groups = {}
  const legend = readRackLegend(words, source, exclude)
  const text = lines(items)
  const multi = text.filter((s) => /\b(?:floor plan|plan view|plan de planta)\b/i.test(s.text)).length > 1
  for (const [i, line] of text.entries()) {
    const pair = beamPair(text[i - 1], line)
    const s = pair ? text[i - 1].text + ' ' + line.text : line.text
    if (s.length > 100) continue
    const hit = callout(s)
    if (!hit) continue
    if (pair) exclude.add(text[i - 1].parts[0])
    for (const part of line.parts) exclude.add(part)
    const group = groups[hit.key] ??= { values: [], count: 0, typical: false, upright: false }
    if (group.values.length < 12 && !group.values.some((m) => Math.abs(m - hit.m) < 0.01))
      group.values.push(hit.m)
    group.count = Math.min(999, group.count + 1)
    group.typical ||= !!hit.general
    group.upright ||= !!hit.upright
  }
  if (!Object.keys(groups).length && !legend.length) return
  for (const g of Object.values(groups)) g.values.sort((a, b) => a - b)
  return { source, multi, groups, ...(legend.length ? { legend } : {}) }
}

// Record a user's verified dimension without a file or a conversion to
// per-area mounting settings. The count describes matching drawing labels.
export function enteredUpright(m, count = 1) {
  if (!validHeight(m, true) || !Number.isInteger(count) || count < 1 || count > 999)
    throw Error('Check the upright height and number of matching labels.')
  return { source: 'Entered', multi: false, groups: {
    rack: { values: [m], count, typical: true, upright: true },
  } }
}

export function validSheetHeights(s) {
  if (s?.source === 'Entered' && (s.multi || Object.keys(s.groups || {}).length !== 1 ||
      !s.groups?.rack?.upright || !s.groups.rack.typical || s.groups.rack.values?.length !== 1)) return false
  return !!s && ['PDF', 'OCR', 'Entered'].includes(s.source) && typeof s.multi === 'boolean' &&
    !!s.groups && typeof s.groups === 'object' && !Array.isArray(s.groups) &&
    (s.legend === undefined || (s.source !== 'Entered' && validLegend(s.legend) &&
      s.legend.every(entry => entry.source === s.source))) &&
    (Object.keys(s.groups).length > 0 || !!s.legend) && Object.entries(s.groups).every(([key, g]) =>
      [...readingKeys, 'load', 'beam'].includes(key) && g && Array.isArray(g.values) && g.values.length >= 1 &&
      g.values.length <= 12 && g.values.every((v) => validHeight(v, ['rack', 'beam', 'load'].includes(key))) &&
      Number.isInteger(g.count) && g.count >= g.values.length && g.count <= 999 &&
      typeof g.typical === 'boolean' && typeof g.upright === 'boolean')
}

// A supplemental elevations page may only contain racks. Preserve other
// categories from earlier pages of the same map when the source matches.
export function withSheetReadings(p, readings) {
  const prev = p.sheetHeights
  if (!prev || prev.source !== readings.source || prev.multi !== readings.multi)
    return { ...p, sheetHeights: readings }
  const groups = { ...prev.groups, ...readings.groups }
  return { ...p, sheetHeights: { ...prev, ...readings, groups } }
}
