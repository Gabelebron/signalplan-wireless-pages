import { brief, rackStyle, notesOK } from './preferences.mjs'
import { hosted, hostedRead } from './team.mjs'
import { online, relayRead, startHost, stopHost } from './relay.mjs'
import { distance, box, inside, bounds } from './engine.mjs'
import { readSheetHeights } from './sheet-heights.mjs'
import { rackRange, mergeLegends, reviewLegend } from './rack-legend.mjs'
import { validHeight, readingKeys, heightSettings } from './heights.mjs'
import { printedRegions, regionSheet, regionLabel } from './regions.mjs'
import { dimensionBands, numberSheet, bandAt } from './bands.mjs'
import { perimeterRules, perimeterSheet, perimeterRefs } from './perimeter.mjs'
import { sheetTotal, totalAreaLabel } from './area-scale.mjs'
import { usableBoundary, shadedFloor } from './shading.mjs'
import {
  parseLength,
  mergeReferences,
  drawingSpans,
  drawingMask,
  readDimensions,
  scaleEvidence,
} from './dimensions.mjs'

const bridge = 'http://127.0.0.1:8765/'
let session
export const paired = () => hosted || online() || Boolean(session)
export const disconnect = async () => {
  session = null
  await stopHost()
}
export async function connect(code) {
  if (!/^\d{8}$/.test(code))
    throw Error('Enter the eight digits shown in the local helper. Never enter an API key here.')
  const result = await send('pair', code, {})
  if (!/^[0-9a-f]{64}$/.test(result.session)) throw Error('Could not pair with the helper.')
  if (result.protocol !== 2)
    throw Error(
      'Your helper needs an update. Download the latest ZIP below, close the old helper and start the new one.',
    )
  session = result.session
  try {
    await startHost((data, signal) => send('read', session, data, signal))
  } catch (e) {
    session = null
    throw e
  }
}
async function send(path, token, data, signal) {
  let res
  try {
    res = await fetch(bridge + path, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: signal || AbortSignal.timeout(8500),
    })
  } catch {
    if (signal?.aborted) throw Error('Analysis canceled.')
    throw Error(
      'Start the local helper on this computer. Check that this browser allows SignalPlan to connect to the helper on 127.0.0.1.',
    )
  }
  if (res.status === 401) disconnect()
  const json = await res.json()
  if (!res.ok) throw Error(typeof json.error === 'string' ? json.error : 'Analysis failed.')
  return json
}
export async function readAI(p, signal, revision) {
  if (!paired()) throw Error('Connect your AI service first.')
  const data = { image: p.image, brief: brief(p) }
  if (!notesOK(data.brief.additionalInstructions))
    throw Error('Remove credentials or shorten the site instructions.')
  const timeout = AbortSignal.timeout(245000)
  const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout
  const result = hosted
    ? await hostedRead(data, cancel)
    : session
      ? await send('read', session, data, cancel)
      : await relayRead(p, revision, cancel)
  return observations(p, result)
}

function heightReading(label) {
  const v = parseLength(label)
  return validHeight(v) ? v : null
}
function heightReadings(raw) {
  const out = {}
  const rackLegend = []
  const conflicts = new Set()
  for (const item of Array.isArray(raw?.heights) ? raw.heights.slice(0, 10) : []) {
    const key = item?.type
    if (!readingKeys.includes(key) || (key !== 'rack' && conflicts.has(key))) continue
    const range = key === 'rack' && rackRange(item.label)
    const v = key === 'rack' ? range?.high : heightReading(item.label)
    if (!v) continue
    if (range) rackLegend.push({ ...range, kind: 'rack', source: 'AI' })
    if (conflicts.has(key)) continue
    if (out[key] && Math.abs(out[key] - v) > 0.01) {
      delete out[key]
      conflicts.add(key)
    } else out[key] = v
  }
  const mixed = conflicts.delete('rack')
  return { out, conflicts, rackLegend: mixed || rackLegend.some(t => t.low !== t.high) ? rackLegend : [] }
}

// Only attach a new reading to an existing footprint on a clear one-to-one match.
function sameRow(r, o) {
  const w = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x)
  const h = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y)
  return w > 0 && h > 0 && w * h >= 0.75 * Math.max(r.w * r.h, o.w * o.h)
}
export function applyHeightReadings(p, result) {
  p.cfg.heights = heightSettings(p.cfg)
  if (result.legendScanned) p.legendScanned = true
  p.heightEvidence = result.heightEvidence || {}
  if (result.rackLegend?.length)
    p.rackLegend = mergeLegends(p.rackLegend?.filter(t => t.source === 'OCR'), result.rackLegend)
  for (const r of p.racks) {
    const matches = (result.rackReadings || []).filter((o) => sameRow(r, o))
    if (matches.length === 1 && p.racks.filter((o) => sameRow(matches[0], o)).length === 1) {
      r.readHeight = matches[0].readHeight
      if (matches[0].readLow) r.readLow = matches[0].readLow
      else delete r.readLow
    }
  }
}

// Decode untrusted model output into bounded drawing primitives. Plain review notes are escaped at display time.
export function observations(p, raw) {
  const valid = (n) => Number.isFinite(n) && n >= 0 && n <= 1000
  const point = (q) => (valid(q?.x) && valid(q?.y) ? { x: (p.w * q.x) / 1000, y: (p.h * q.y) / 1000 } : null)
  const list = (items, n) => (Array.isArray(items) ? items.slice(0, n) : [])
  const segments = (items, n) =>
    list(items, n)
      .map((t) => ({ a: point(t?.a), b: point(t?.b), label: t?.label }))
      .filter((t) => t.a && t.b && distance(t.a, t.b) > Math.max(p.w, p.h) * 0.012)
  const spans = segments(raw?.dimensions, 16)
  const refs = spans
    .filter(
      (t) =>
        parseLength(t.label) &&
        Math.min(Math.abs(t.a.x - t.b.x), Math.abs(t.a.y - t.b.y)) < 0.08 * distance(t.a, t.b),
    )
    .map((t) => ({ ...t, origin: 'AI' }))
  const suggestions = { ai: true, walls: [], racks: [], rooms: [] }
  const contour = list(raw?.boundary, 60).map(point)
  if (contour.length > 3 && contour[0] && contour.at(-1) && distance(contour[0], contour.at(-1)) < 1)
    contour.pop()
  if (usableBoundary(p, contour)) suggestions.boundary = contour
  else if (usableBoundary(p, p.suggestions?.boundary)) suggestions.boundary = p.suggestions.boundary
  const delta = 0.005 * Math.max(p.w, p.h)
  for (const { a, b } of segments(raw?.walls, 50)) {
    if (
      [...p.walls, ...suggestions.walls].some(
        (o) => Math.min(distance(a, o.a) + distance(b, o.b), distance(a, o.b) + distance(b, o.a)) < delta * 2,
      )
    )
      continue
    suggestions.walls.push({ a, b, material: 'Drywall', loss: 3 })
  }
  const { out: heightEvidence, conflicts, rackLegend } = heightReadings(raw)
  const rackReadings = []
  for (const item of list(raw?.racks, 45)) {
    const [segment] = segments([item], 1)
    if (!segment) continue
    const { a, b } = segment
    const r = box(a, b)
    if (Math.min(r.w, r.h) < 2 || r.w * r.h > 0.25 * p.w * p.h) continue
    const top = rackRange(item.height)
    if (top) {
      r.readHeight = top.high
      if (top.low !== top.high) r.readLow = top.low
      rackReadings.push(r)
    }
    if (
      [...p.racks, ...suggestions.racks].some(
        (o) => distance(r, o) < delta && Math.abs(r.w - o.w) + Math.abs(r.h - o.h) < delta * 2,
      )
    )
      continue
    suggestions.racks.push({ ...r, ...rackStyle(p.cfg) })
  }
  for (const c of list(raw?.closets, 12)) {
    const q = point(c?.position)
    if (!q || !['MDF', 'IDF'].includes(c.kind) || !inside(q, suggestions.boundary || p.outline)) continue
    if ([...p.rooms, ...suggestions.rooms].some((o) => distance(o, q) < delta * 3)) continue
    suggestions.rooms.push({ ...q, kind: c.kind })
  }
  suggestions.zones = []
  suggestions.omit = []
  for (const t of list(raw?.areas, 16)) {
    const a = point(t?.a),
      b = point(t?.b)
    if (!a || !b || !['priority', 'no_mount'].includes(t.purpose)) continue
    const r = box(a, b)
    if (
      Math.min(r.w, r.h) < 2 ||
      r.w * r.h > p.w * p.h * 0.5 ||
      !inside({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, suggestions.boundary || p.outline)
    )
      continue
    const key = t.purpose === 'priority' ? 'zones' : 'omit'
    if (
      [...(p[key] || []), ...suggestions[key]].some(
        (o) => distance(r, o) < delta && Math.abs(o.w - r.w) + Math.abs(o.h - r.h) < 2 * delta,
      )
    )
      continue
    suggestions[key].push(key === 'omit' ? { ...r, mountOnly: true } : r)
  }
  // Only annotated work areas on the active floor inform hardware selection.
  const spaces = []
  for (const item of list(raw?.spaces, 32)) {
    const a = point(item?.a),
      b = point(item?.b)
    if (!a || !b || !['office', 'warehouse'].includes(item.kind)) continue
    const r = box(a, b)
    if (
      r.w < 3 ||
      r.h < 3 ||
      !inside({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, suggestions.boundary || p.outline)
    )
      continue
    spaces.push({ ...r, kind: item.kind })
  }
  if (spaces.length) suggestions.spaces = spaces
  const review = list(raw?.checks, 8)
    .filter((t) => notesOK(t) && t.trim())
    .map((t) => t.trim().slice(0, 220))
  if (conflicts.size) {
    review.unshift('The drawing gives conflicting heights. Check AP and rack heights before applying.')
    review.length = Math.min(8, review.length)
  }
  const legend = mergeLegends(rackLegend, reviewLegend(review))
  return {
    review,
    heightEvidence,
    ...(legend.length ? { rackLegend: legend } : {}),
    rackReadings,
    references: mergeReferences(refs, drawingSpans(p, spans, 'AI')),
    variableScale: raw?.variableScale === true,
    suggestions,
  }
}

async function recognize(source, progress, signal, regions, heightLines, heightWords, legendOnly = false, totals) {
  const { default: OCR } = await import('./ocr/tesseract.esm.min.js')
  const asset = (file) => new URL('./studio/ocr/' + file, document.baseURI).href
  let pass,
    previous = -1
  const worker = await OCR.createWorker('eng', 1, {
    logger({ status, progress: fraction }) {
      if (signal.aborted || !pass || status !== 'recognizing text' || !Number.isFinite(fraction)) return
      const percent = Math.round(fraction * 100)
      if (percent === previous) return
      previous = percent
      progress(pass + ' · ' + percent + '%')
    },
    workerPath: asset('worker.min.js'),
    corePath: asset('tesseract-core-lstm.wasm.js'),
    langPath: asset(''),
    workerBlobURL: false,
  })
  const labels = []
  // Terminating the worker releases the raster immediately on cancel. Its
  // recognition promise can remain pending, so explicitly settle the wait.
  let stop
  const stopped = new Promise((resolve) => {
    stop = () => resolve(null)
  })
  signal.addEventListener('abort', stop, { once: true })
  const areaLines = []
  const recognizeLines = async canvas => {
    const result = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: true }), stopped])
    return (result?.data?.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []))
  }
  try {
    if (signal.aborted) return []
    await worker.setParameters({ tessedit_pageseg_mode: OCR.PSM.SPARSE_TEXT })
    if (regions?.rules) {
      pass = 'Verifying exterior dimensions'
      for (const scale of [1, 1.25, 2]) {
        if (signal.aborted) return []
        const tile = document.createElement('canvas')
        tile.width = source.width * scale
        tile.height = source.height * scale
        tile.getContext('2d').drawImage(source, 0, 0, tile.width, tile.height)
        const lines = await recognizeLines(tile)
        const refs = perimeterRefs(regions.rules, lines, scale)
        if (refs.length) return refs
      }
      return []
    }
    for (const rotated of regions || legendOnly ? [false] : [false, true]) {
      if (signal.aborted) break
      pass = legendOnly ? 'Reading legends and floor totals' : regions
        ? 'Reading dimension lines'
        : rotated
          ? 'Step 2 of 2 · Reading vertical labels'
          : 'Step 1 of 2 · Reading horizontal labels'
      previous = -1
      progress(pass + '…')
      let canvas = source
      if (rotated) {
        canvas = document.createElement('canvas')
        canvas.width = source.height
        canvas.height = source.width
        const ctx = canvas.getContext('2d')
        ctx.setTransform(0, 1, -1, 0, source.height, 0)
        ctx.drawImage(source, 0, 0)
      }
      const result = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: true }), stopped])
      if (!result || signal.aborted) break
      const { data } = result
      for (const block of data.blocks || [])
        for (const paragraph of block.paragraphs || [])
          for (const line of paragraph.lines || []) {
            const words = line.words || []
            if (totals && !rotated && words.length)
              areaLines.push({ text: words.map(w => w.text).join(' '), box: line.bbox })
            if (!rotated && heightWords)
              for (const { text, confidence, bbox } of words)
                heightWords.push({ str: text, confidence, bbox })
            if (heightLines && words.length && words.every((word) => word.confidence >= 65)) {
              const label = { str: words.map((word) => word.text).join(' ') }
              heightLines.push(label)
              if (legendOnly || readSheetHeights([label], 'OCR') || /^\s*[\d.'"\s–-]+(?:ft|m|in)?\s+(?:tall|high)\b/i.test(label.str)) continue
            }
            if (legendOnly) continue
            if (regions?.bands) {
              for (const word of words) {
                const { x0, y0, x1, y1 } = word.bbox
                const row = bandAt(regions.bands, x0, y0)
                if (!row || word.confidence < 60 || row !== bandAt(regions.bands, x1 - 1, y1 - 1)) continue
                const point = (q) => ({ x: q.x / regions.factor, y: q.y / regions.factor })
                labels.push({ a: point(row.a), b: point(row.b), label: word.text })
              }
              continue
            }
            for (let i = 0; i < words.length; i++) {
              let found
              for (let n = 1; n <= 4 && i + n <= words.length; n++) {
                const group = words.slice(i, i + n),
                  label = group
                    .map((w) => w.text)
                    .join(' ')
                    .trim()
                if (!parseLength(label) || group.some((w) => w.confidence < 45)) continue
                const left = group[0].bbox.x0,
                  right = group.at(-1).bbox.x1
                const top = Math.min(...group.map((w) => w.bbox.y0)),
                  bottom = Math.max(...group.map((w) => w.bbox.y1))
                if (regions) {
                  const mapped = regionLabel(regions, left, right, top, bottom, label)
                  if (mapped) found = mapped
                  continue
                }
                const x = (left + right) / 2,
                  y = (top + bottom) / 2
                found = {
                  label,
                  x: rotated ? y : x,
                  y: rotated ? source.height - x : y,
                  h: (bottom - top) * 1.25,
                  w: right - left,
                  vertical: rotated,
                }
              }
              if (found) labels.push(found)
            }
          }
    }
    if (totals && !signal.aborted && !totals.floorTotal) {
      const reading = sheetTotal(areaLines.map(l => l.text), 'OCR')
      const hit = reading && areaLines.find(l => totalAreaLabel(l.text))
      if (hit?.box) {
        // Confirm the number and units in a separately enlarged crop. The
        // full-sheet pass often gives comma-separated values a low score.
        const { x0, y0, x1, y1 } = hit.box
        const w = x1 - x0 + 50, h = y1 - y0 + 22
        const tile = document.createElement('canvas')
        tile.width = w * 2
        tile.height = h * 2
        const ctx = tile.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, tile.width, tile.height)
        ctx.drawImage(source, x0 - 25, y0 - 11, w, h, 0, 0, tile.width, tile.height)
        pass = 'Verifying total floor area'
        const lines = await recognizeLines(tile)
        const check = sheetTotal(lines.map(l => l.words.map(w => w.text).join(' ')), 'OCR')
        if (!signal.aborted && check?.value === reading.value && check.unit === reading.unit)
          totals.floorTotal = reading
      }
    }
  } finally {
    signal.removeEventListener('abort', stop)
    await worker.terminate()
  }
  return labels
}
export async function scanExterior(page, canvas, ratio, progress, signal, rotation) {
  const rules = perimeterRules(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
  if (new Set(rules.map(r => r.vertical)).size < 2 || signal.aborted) return []
  progress('Enlarging small dimension labels from the PDF…')
  const tiles = await perimeterSheet(page, ratio, rules, signal, rotation)
  if (tiles && !signal.aborted) return recognize(tiles, progress, signal, { rules })
  return []
}

export async function scanSheetHeights(canvas, progress, signal, legendOnly = false, totals) {
  const lines = [], words = []
  await recognize(canvas, progress, signal, null, lines, words, legendOnly, totals)
  if (signal.aborted) return
  return readSheetHeights(lines, 'OCR', new Set(), words)
}

// Legacy image-only plans may have completed the scale pass before the
// legend was read. Work on the saved drawing locally, with no AI call or
// shared write. A manual height always wins over recovered evidence.
export async function recoverRackLegend(p, progress = () => {}, signal = new AbortController().signal) {
  if (!p.image || p.planPanel || p.sheetHeights?.multi || p.sheetHeights?.legend ||
      p.sheetHeights?.source === 'Entered' || p.rackLegend?.some(t => t.source === 'OCR') ||
      Math.max(p.w, p.h) > 4096) return p
  const image = new Image()
  image.src = p.image
  await image.decode()
  if (signal.aborted) return p
  const canvas = document.createElement('canvas')
  canvas.width = p.w
  canvas.height = p.h
  canvas.getContext('2d').drawImage(image, 0, 0, p.w, p.h)
  const readings = await scanSheetHeights(canvas, progress, signal, true)
  if (signal.aborted) return p
  if (!readings?.legend || readings.multi) return { ...p, legendScanned: true }
  return { ...p, legendScanned: true, rackLegend: mergeLegends(readings.legend, p.rackLegend) }
}
async function tickMeasurements(p, pixels, factor, progress, signal) {
  const bands = dimensionBands(pixels)
  if (bands.length < 4 || signal.aborted) return
  const { width, height, data } = numberSheet(bands)
  const tiles = document.createElement('canvas')
  tiles.width = width
  tiles.height = height
  tiles.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
  const words = await recognize(tiles, progress, signal, { bands, factor })
  if (signal.aborted) return
  const references = drawingSpans(p, words, 'OCR')
  if (!references.length) return
  const combined = mergeReferences(p.references || [], references)
  if (!scaleEvidence({ ...p, references: combined })?.canPreview) return
  const boundary = p.suggestions?.boundary || shadedFloor(p, pixels)
  return { references, labels: [], ...(boundary ? { boundary } : {}) }
}

// Reopen previous AI results without issuing another AI request or writing
// a new shared revision. A teammate still chooses whether to apply the layout.
export async function recoverAnalysis(p, progress = () => {}, signal = AbortSignal.timeout(90000)) {
  if (
    !p.image ||
    p.ppm ||
    !p.analyzedAt ||
    p.aps.length ||
    p.variableScale ||
    scaleEvidence(p)?.canPreview ||
    Math.max(p.w, p.h) > 4096
  )
    return p
  progress('Locating printed spans…')
  const scan = await readLocal(p, progress, signal, true)
  if (!scan) return p
  const plan = { ...p, references: mergeReferences(p.references || [], scan.references) }
  if (scan.floorTotal) plan.floorTotal = scan.floorTotal
  if (scan.legendScanned) plan.legendScanned = true
  if (scan.sheetHeights && !plan.sheetHeights) plan.sheetHeights = scan.sheetHeights
  else if (scan.sheetHeights?.legend && !scan.sheetHeights.multi && !plan.sheetHeights?.legend)
    plan.rackLegend = mergeLegends(scan.sheetHeights.legend, plan.rackLegend)
  if (scan.boundary) plan.suggestions = { walls: [], racks: [], ...p.suggestions, boundary: scan.boundary }
  return plan
}

// On a previously analyzed sheet, read the title block before scanning dense
// racks. The bounding box of the detected floor defines each margin.
// Retain every available margin so conflicting page totals can be detected.
export function titleMargins(p, factor) {
  if (!p.suggestions?.ai || !p.suggestions.boundary?.length || p.planPanel ||
      p.manualBoundary || p.references?.length || p.scaleHint?.ratio || p.sheetHeights?.multi ||
      p.variableScale || p.ppm || p.floorTotal) return []
  const {x,y,w,h} = bounds(p.suggestions.boundary)
  return [[0,0,p.w,y], [0,y+h,p.w,p.h-y-h], [0,y,x,h], [x+w,y,p.w-x-w,h]]
    .map(r => r.map(n => Math.round(n * factor)))
    .filter(([, , width, height]) => width >= 105 && height >= 40)
}

async function readMargins(p, canvas, factor, progress, signal) {
  const margins = titleMargins(p, factor)
  if (!margins.length) return
  const tile = document.createElement('canvas')
  tile.width = Math.max(...margins.map(r => r[2]))
  tile.height = margins.reduce((n,r) => n + r[3] + 24, 0)
  if (tile.width * tile.height > 0.65 * canvas.width * canvas.height) return
  const ctx = tile.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, tile.width, tile.height)
  let pos = 0
  for (const [x,y,w,h] of margins) {
    ctx.drawImage(canvas, x, y, w, h, 0, pos, w, h)
    pos += h + 24
  }
  const totals = {}
  const sheetHeights = await scanSheetHeights(tile, progress, signal, true, totals)
  if (!signal.aborted && totals.floorTotal && !sheetHeights?.multi)
    return { references: [], labels: [], ...totals, sheetHeights }
}

export async function readLocal(p, progress, signal, bandsOnly = false) {
  const img = new Image()
  img.src = p.image
  await img.decode()
  const canvas = document.createElement('canvas')
  const factor = Math.min(1, 3200 / Math.max(p.w, p.h))
  canvas.width = Math.round(p.w * factor)
  canvas.height = Math.round(p.h * factor)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  if (signal.aborted) return null
  if (bandsOnly) {
    const margin = await readMargins(p, canvas, factor, progress, signal)
    if (margin || signal.aborted) return margin
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  if (!p.ppm && !p.variableScale && !p.suggestions?.enclosed) {
    const scan = await tickMeasurements(p, pixels, factor, progress, signal)
    if (scan) return scan
  }
  if (signal.aborted) return null
  if (bandsOnly) {
    if (p.floorTotal || p.planPanel || p.manualBoundary || !p.suggestions?.ai ||
        !p.suggestions.boundary || p.references?.length || p.scaleHint?.ratio || p.sheetHeights?.multi) return null
    const totals = {}
    const sheetHeights = await scanSheetHeights(canvas, progress, signal, true, totals)
    if (signal.aborted) return null
    return { references: [], labels: [], ...totals, sheetHeights, legendScanned: true }
  }
  const raster = drawingMask(pixels)
  if (p.suggestions?.enclosed && factor === 1 && !signal.aborted) {
    progress('Locating dimension lines inside the floor…')
    const regions = printedRegions(pixels, raster, p.outline)
    if (regions.length >= 4) {
      const labels = await recognize(regionSheet(canvas, regions), progress, signal, regions)
      if (signal.aborted) return null
      const references = readDimensions(raster, labels, 'OCR')
      const ev = scaleEvidence({ ...p, references })
      if (ev?.scanEstimate && ev.canPreview)
        return { references, labels: [...new Set(labels.map((t) => t.label))].slice(0, 30) }
    }
  }
  if (signal.aborted) return null
  const lines = [], words = []
  const totals = {}
  const labels = await recognize(canvas, progress, signal, null, lines, words, false,
    p.floorTotal || p.planPanel ? undefined : totals)
  if (signal.aborted) return null
  const references = readDimensions(raster, labels, 'OCR')
  for (const r of references)
    for (const q of [r.a, r.b]) {
      q.x /= factor
      q.y /= factor
    }
  return { references, ...totals, legendScanned: true, sheetHeights: readSheetHeights(lines, 'OCR', new Set(), words), labels: [...new Set(labels.map((t) => t.label))].slice(0, 30) }
}
