import { bounds, clamp, rectPoints, defaults, materials, models, validOutline, distance } from './engine.mjs'
import { analyzeSheet, applyDrawingEvidence, sheetFeatures } from './sheet.mjs'
import { parseLength } from './dimensions.mjs'

export const makePlan = (name, w, h) => ({
  version: 1,
  key: crypto.randomUUID(),
  name,
  w,
  h,
  image: '',
  ppm: 0,
  source: 'Unscaled',
  cfg: { ...defaults },
  outline: rectPoints({ x: 0, y: 0, w, h }),
  omit: [],
  aps: [],
  rooms: [],
  walls: [],
  racks: [],
})

// Text in a PDF refers to the original sheet, before rasterization. A resized
// sheet can invalidate it, so a detected scale is always shown for review.
export function scaleFromText(text, pxPerPoint) {
  const t = text.replace(/[″“”]/g, '"').replace(/[′’]/g, "'").replace(/\s+/g, ' ')
  if (/\b(?:NOT\s+TO\s+SCALE|N\.?\s*T\.?\s*S\.?|AS SHOWN|AS NOTED|VARIES)\b/i.test(t))
    return { warning: 'Sheet has a variable or unscaled view. Pick a known reference.' }
  const ratios = []
  for (const m of t.matchAll(/(?:^|[^\d:.])1\s*:\s*(\d{2,5})(?!\d|\.\d)/g)) {
    const n = Number(m[1])
    if (n >= 10 && n <= 5000) ratios.push(n)
  }
  for (const m of t.matchAll(
    /(?:^|[^\d./])(?:(\d+)[ -])?(\d+)(?:\s*\/\s*(\d+))?\s*(?:"|in(?:ch(?:es)?)?\.?)\s*=\s*(\d+)\s*(?:'|ft|feet)(?:\s*-?\s*(\d+)\s*")?/gi,
  )) {
    const inches = Number(m[1] || 0) + Number(m[2]) / Number(m[3] || 1)
    const n = (Number(m[4]) * 12 + Number(m[5] || 0)) / inches
    if (n >= 1 && n <= 5000) ratios.push(n)
  }
  const unique = [...new Set(ratios.map((n) => Number(n.toFixed(5))))]
  if (unique.length > 1) return { warning: 'Multiple drawing scales found. Select the scale for this view.' }
  if (!unique.length) return { warning: 'No single printed scale found. Use a known width or two points.' }
  const ratio = unique[0]
  return { ratio, ppm: (pxPerPoint * 72) / (0.0254 * ratio) }
}

// Detect long strokes in a downsampled luminance mask. Coalesce line weight
// first. Only repeated, aligned, narrow closed rectangles suggest rack rows.
export function detect(data, w, h, sx = 1, sy = 1) {
  const min = Math.max(15, Math.round(Math.max(w, h) * 0.056)),
    maxGap = 2
  const dark = new Uint8Array(w * h)
  for (let i = 0; i < dark.length; i++) {
    dark[i] = data[4 * i] * 0.3 + data[4 * i + 1] * 0.59 + data[4 * i + 2] * 0.11 < 162 ? 1 : 0
  }
  function sweep(vertical) {
    const lines = [],
      len = vertical ? h : w,
      breadth = vertical ? w : h
    for (let k = 0; k < breadth; k++) {
      let start = -1,
        last = -1
      for (let t = 0; t <= len; t++) {
        if (t < len && dark[vertical ? t * w + k : k * w + t]) {
          if (start < 0) start = t
          last = t
        } else if (start >= 0 && (t - last > maxGap || t === len)) {
          if (last - start >= min) {
            const old = lines.findLast(
              (l) => k - l.last <= 3 && Math.abs(l.lo - start) < 6 && Math.abs(l.hi - last) < 6,
            )
            if (old) {
              old.last = k
              old.pos = (k + old.first) / 2
            } else lines.push({ vertical, pos: k, first: k, last: k, lo: start, hi: last, len: last - start })
          }
          start = -1
        }
      }
    }
    return lines
      .filter((l) => l.last - l.first < min * 0.5)
      .sort((a, b) => b.len - a.len)
      .slice(0, 160)
  }
  const lines = [...sweep(true), ...sweep(false)]
  const point = (l, t, pos = l.pos) => (l.vertical ? { x: pos * sx, y: t * sy } : { x: t * sx, y: pos * sy })
  const pairs = []
  for (const a of lines) {
    for (const b of lines) {
      const width = b.pos - a.pos
      if (
        b.vertical !== a.vertical ||
        width < 5 ||
        width > a.len / 3 ||
        width > Math.max(w, h) / 10 ||
        Math.abs(b.hi - a.hi) > 5 ||
        Math.abs(b.lo - a.lo) > 5
      )
        continue
      const capped = (t) => {
        for (let z = -3; z <= 3; z++) {
          let seen = 0
          for (let k = Math.round(a.pos); k <= b.pos; k++)
            if (dark[a.vertical ? (t + z) * w + k : k * w + t + z]) seen++
          if (seen > width * 0.68) return true
        }
        return false
      }
      if (capped(a.lo) && capped(a.hi)) pairs.push({ a, b, width })
    }
  }
  const used = new Set(),
    racks = []
  for (const pair of pairs.sort((a, b) => b.a.len - a.a.len || a.width - b.width)) {
    const { a, b, width } = pair
    if (
      used.has(a) ||
      used.has(b) ||
      !pairs.some(
        (c) =>
          c !== pair &&
          c.a.vertical === a.vertical &&
          Math.abs(c.width - width) < 4 &&
          Math.abs(a.lo - c.a.lo) < 7 &&
          Math.abs(a.hi - c.a.hi) < 7 &&
          Math.abs(c.a.pos - a.pos) > width + 3,
      )
    )
      continue
    // The outlines of back-to-back pallet racks often contain extra rails.
    // Absorb nearby rails with matching ends, without reaching across an aisle.
    let left = a.pos,
      right = b.pos
    const aligned = lines.filter(
      (l) => l.vertical === a.vertical && Math.abs(l.lo - a.lo) < 7 && Math.abs(l.hi - a.hi) < 9,
    )
    const railGap = Math.min(Math.max(5, width * 0.7), Math.max(w, h) * 0.008)
    for (let k = 0; k < 3; k++)
      for (const l of aligned) {
        if (
          l.pos >= left - railGap &&
          l.pos <= right + railGap &&
          !used.has(l) &&
          Math.max(right, l.pos) - Math.min(left, l.pos) <= Math.max(w, h) * 0.038
        ) {
          left = Math.min(l.pos, left)
          right = Math.max(l.pos, right)
        }
      }
    for (const l of aligned) if (l.pos >= left && l.pos <= right) used.add(l)
    racks.push({ ...bounds([point(a, a.lo, left), point(b, b.hi, right)]), material: 'Stocked rack', loss: 9 })
    if (racks.length >= 60) break
  }
  // Repeated rails can produce several boxes for the very same rack. Collapse
  // aligned boxes to avoid charging a signal path for duplicate detections.
  const mergeGap = Math.max(w, h) * 0.005
  for (let i = 0; i < racks.length; i++) {
    const a = racks[i],
      v = a.h > a.w
    const along = v ? 'y' : 'x',
      across = v ? 'x' : 'y',
      length = v ? 'h' : 'w',
      width = v ? 'w' : 'h'
    for (let j = racks.length - 1; j > i; j--) {
      const b = racks[j]
      if (
        v !== b.h > b.w ||
        Math.abs(a[along] - b[along]) > 10 * sx ||
        Math.abs(a[length] - b[length]) > 11 * sx
      )
        continue
      const start = Math.min(a[across], b[across]),
        end = Math.max(a[across] + a[width], b[across] + b[width])
      if (end - start <= a[width] + b[width] + mergeGap * sx) {
        a[across] = start
        a[width] = end - start
        racks.splice(j, 1)
      }
    }
    for (const l of lines) {
      if (
        l.vertical !== v ||
        Math.abs(l.lo * sx - a[along]) > 16 * sx ||
        Math.abs(l.len * sx - a[length]) > 18 * sx
      )
        continue
      const axis = l.pos * (v ? sx : sy),
        oldEnd = a[across] + a[width]
      if (axis < a[across] - mergeGap * 1.5 * sx || axis > oldEnd + mergeGap * 1.5 * sx) continue
      a[across] = Math.min(a[across], axis)
      a[width] = Math.max(oldEnd, axis) - a[across]
      used.add(l)
    }
  }
  const framing = lines.filter(
    (l) =>
      !(l.vertical
        ? l.len > 0.9 * h && (l.pos < 0.04 * w || l.pos > 0.96 * w)
        : l.len > 0.9 * w && (l.pos < 0.04 * h || l.pos > 0.96 * h)),
  )
  const walls = framing
    .filter((l) => !used.has(l))
    .sort((a, b) => b.len - a.len)
    .slice(0, 80)
    .map((l) => ({
      a: point(l, l.lo),
      b: point(l, l.hi),
      material: 'Drywall',
      loss: 3,
    }))
  const points = [...walls.flatMap((w) => [w.a, w.b]), ...racks.flatMap(rectPoints)]
  let b = points.length ? bounds(points) : null
  // Prefer a building's connected head wall and sides over isolated title blocks.
  const top = framing.find((l) => !l.vertical && l.len > 0.65 * w)
  if (top) {
    const sides = framing.filter(
      (l) =>
        l.vertical &&
        l.len > 0.43 * h &&
        Math.abs(l.lo - top.pos) < 0.025 * h &&
        l.pos >= top.lo - 0.02 * w &&
        l.pos <= top.hi + 0.02 * w,
    )
    const left = Math.min(...sides.map((l) => l.pos)),
      right = Math.max(...sides.map((l) => l.pos))
    if (right - left > 0.6 * w)
      b = {
        x: left * sx,
        y: top.pos * sy,
        w: (right - left) * sx,
        h: (Math.max(...sides.map((l) => l.hi)) - top.pos) * sy,
      }
  }
  const outline = b && b.w > 0.3 * w * sx && b.h > 0.3 * h * sy ? rectPoints(b) : null
  return { walls, racks, outline }
}
export async function openPdf(file) {
  const pdf = await import('../assets/pdf-D1f8zVNs.js')
  pdf.GlobalWorkerOptions.workerSrc =
    globalThis.SIGNALPLAN_WORKER || new URL('./pdf.worker.min.mjs', document.baseURI).href
  return pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise
}
export async function mapFile(file, doc, pageNumber = 1) {
  let canvas = document.createElement('canvas'),
    ctx = canvas.getContext('2d', { alpha: false })
  let scale = null,
    sheet
  if (doc) {
    const page = await doc.getPage(pageNumber),
      base = page.getViewport({ scale: 1 })
    const ratio = 3200 / Math.max(base.width, base.height)
    const viewport = page.getViewport({ scale: ratio })
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    const content = await page.getTextContent()
    scale = scaleFromText(content.items.map((t) => t.str).join(' '), ratio)
    scale.pxPerPoint = ratio
    sheet = analyzeSheet(canvas, content.items, viewport)
    canvas = sheet.canvas
    page.cleanup()
  } else {
    const bitmap = await createImageBitmap(file)
    const ratio = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.round(bitmap.width * ratio)
    canvas.height = Math.round(bitmap.height * ratio)
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
  }
  if (canvas.width < 16 || canvas.height < 16) throw Error('Choose a larger floor plan.')
  const p = makePlan(
    file.name.replace(/\.[^.]+$/, '') + (doc?.numPages > 1 ? ' · Sheet ' + pageNumber : ''),
    canvas.width,
    canvas.height,
  )
  p.image = canvas.toDataURL('image/jpeg', 0.94)
  p.scaleHint = scale
  if (sheet) applyDrawingEvidence(p, sheet)
  p.suggestions = sheetFeatures(canvas, scan(canvas), p.references || [], sheet?.marks)
  if (p.suggestions.outline) p.outline = p.suggestions.outline
  return p
}
export function scan(image) {
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('2d')
  const r = Math.min(1, 2000 / Math.max(image.width, image.height))
  const w = (canvas.width = Math.round(image.width * r)),
    h = (canvas.height = Math.round(image.height * r))
  ctx.drawImage(image, 0, 0, w, h)
  return detect(ctx.getImageData(0, 0, w, h).data, w, h, image.width / w, image.height / h)
}
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
export const limits = {
  power: [0, 30],
  client: [0, 30],
  margin: [0, 30],
  gain: [-10, 25],
  target: [-90, -35],
  height: [1, 40],
  device: [0, 15],
  exponent: [1.5, 5],
  spacing: [3, 80],
  clearance: [0, 12],
  rackClearance: [0, 12],
  rise: [0, 100],
  slack: [0, 100],
  cords: [0, 100],
}
export function validate(p) {
  function assert(ok) {
    if (!ok) throw Error('Invalid SignalPlan file. Open a saved plan or import a PDF or image.')
  }
  assert(
    p?.version === 1 &&
      typeof p.name === 'string' &&
      p.name.length < 300 &&
      range(p.w, 16, 20000) &&
      range(p.h, 16, 20000) &&
      range(p.ppm, 0, 1e6),
  )
  assert(
    (p.demo === true && !p.image) ||
      (typeof p.image === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image)),
  )
  assert(Object.hasOwn(models, p.cfg.model))
  for (const [k, [lo, hi]] of Object.entries(limits))
    assert((k === 'gain' && p.cfg.gain == null) || range(p.cfg[k], lo, hi))
  const point = (q) => q && range(q.x, 0, p.w + 0.01) && range(q.y, 0, p.h + 0.01)
  const rect = (q) => point(q) && range(q.w, 0, p.w) && range(q.h, 0, p.h)
  const barrier = (q) => range(q.loss, 0, 80) && Object.hasOwn(materials, q.material)
  const list = (l, n, test) => assert(Array.isArray(l) && l.length <= n && l.every(test))
  list(p.outline, 1000, point)
  assert(validOutline(p.outline))
  list(p.racks, 500, (q) => rect(q) && barrier(q))
  list(p.omit, 300, rect)
  list(p.walls, 1000, (q) => point(q.a) && point(q.b) && barrier(q))
  list(p.rooms, 100, (q) => point(q) && /^(MDF|IDF)\d+$/.test(q.id) && typeof q.id === 'string')
  list(
    p.aps,
    500,
    (q) =>
      point(q) &&
      Number.isSafeInteger(q.id) &&
      q.id > 0 &&
      (!q.room || p.rooms.some((r) => r.id === q.room)) &&
      (!q.via || (Array.isArray(q.via) && q.via.length <= 500 && q.via.every(point))),
  )
  for (const arr of [p.aps, p.rooms]) assert(new Set(arr.map((q) => q.id)).size === arr.length)
  if (p.scaleHint)
    assert(
      range(p.scaleHint.pxPerPoint, 0.00001, 1e6) && (!p.scaleHint.ratio || range(p.scaleHint.ratio, 1, 1e5)),
    )
  if (p.notice !== undefined) assert(typeof p.notice === 'string' && p.notice.length <= 600)
  if (p.references)
    list(
      p.references,
      32,
      (r) =>
        point(r.a) &&
        point(r.b) &&
        distance(r.a, r.b) > 0 &&
        parseLength(r.label) > 0 &&
        ['PDF', 'OCR', 'AI'].includes(r.origin),
    )
  if (p.dimensionLabels) list(p.dimensionLabels, 40, (t) => parseLength(t) > 0)
  if (p.suggestions) {
    list(p.suggestions.walls, 80, (q) => point(q.a) && point(q.b) && barrier(q))
    list(p.suggestions.racks, 60, (q) => rect(q) && barrier(q))
    if (p.suggestions.rooms) list(p.suggestions.rooms, 15, (r) => point(r) && ['MDF', 'IDF'].includes(r.kind))
    if (p.suggestions.boundary) {
      list(p.suggestions.boundary, 60, point)
      assert(validOutline(p.suggestions.boundary))
    }
  }
  return p
}
export function fromShared(f, name) {
  const p = makePlan(name, f.mapSize.width, f.mapSize.height)
  p.image = f.mapUrl
  const cal = f.calibration
  if (cal?.length === 2 && f.distanceM > 0 && ['manual', 'printed'].includes(f.scaleSource)) {
    p.ppm = distance(cal[0], cal[1]) / f.distanceM
    p.source = 'Shared reference'
  }
  if (f.areaPoints?.length >= 3 && f.coverageClosed !== false) p.outline = structuredClone(f.areaPoints)
  if (f.areaPoints?.length === 2) p.outline = rectPoints(bounds(f.areaPoints))
  p.walls = (f.walls || []).map((w) => ({
    a: { ...w.a },
    b: { ...w.b },
    material: { glass: 'Glass', brick: 'Brick', concrete: 'Concrete' }[w.material] || 'Drywall',
    loss: w.lossDb ?? 3,
  }))
  p.omit = (f.exclusions || []).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height }))
  p.aps = (f.aps || []).map((a, i) => ({ x: a.x, y: a.y, id: i + 1 }))
  p.cfg.model = f.model || 'AP-635'
  p.cfg.spacing = clamp(f.spacingM || 20, 3, 80)
  return validate(p)
}
export function catalogFromPayload(data) {
  const floors = []
  const slugs = new Set()
  const active = [data?.projectId, data?.buildingId, data?.floorId].join('::')
  for (const project of data?.portfolio || [])
    for (const building of project.buildings || [])
      for (const floor of building.floors || []) {
        const id = [project.id, building.id, floor.id].join('::')
        const f = data.floors?.[id]
        if (!f?.mapUrl) continue
        // Correct a legacy title for display only when the drawing confirms the spelling.
        const title =
          /^devener$/i.test(project.name) && /^denver\b/i.test(f.mapName)
            ? 'Denver'
            : String(project.name || 'Untitled')
        const name =
          project.buildings.length === 1 && building.floors.length === 1
            ? title
            : [title, building.name, floor.name].join(' / ')
        const base =
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'floor'
        let slug = base
        for (let i = 2; slugs.has(slug); i++) slug = base + '-' + i
        slugs.add(slug)
        floors.push({ name, slug, active: active === id, f })
      }
  return floors.sort((a, b) => a.name.localeCompare(b.name))
}
export async function sharedFloors() {
  // A read-only copy. Never send local images or edits to the public database.
  const res = await fetch(
    'https://avantor-site-budget-planner-default-rtdb.firebaseio.com/signalplan/state/payload.json',
    { cache: 'no-store', signal: AbortSignal.timeout(15000) },
  )
  if (!res.ok) throw Error('The shared workspace is unavailable. Your local drafts are unchanged.')
  return catalogFromPayload(await res.json())
}
