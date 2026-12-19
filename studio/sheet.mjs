import { bounds, rectPoints, inside } from './engine.mjs'
import { monochromeFloor } from './footprint.mjs'
import { rackStyle } from './preferences.mjs'
import { readSheetHeights } from './sheet-heights.mjs'
import { drawingMask, pdfLabels, readDimensions, scaleEvidence, parseLength } from './dimensions.mjs'

// Separate captioned floor plans from rack elevations, sections and the title block.
// Only crop when a real ink divider lies between the two captions.
export function planPanel(raster, items, viewport) {
  const { width: w, height: h, mask } = raster
  const marks = items
    .filter((t) => t.str?.trim() && t.transform)
    .map((t) => {
      const [x, y] = viewport.convertToViewportPoint(t.transform[4], t.transform[5])
      return { x, y, text: t.str }
    })
  const plans = marks.filter((t) => /\b(?:floor plan|plan view|plan de planta)\b/i.test(t.text))
  const details = marks.filter((t) => /\b(?:elevations?|sections?|details?)\b/i.test(t.text))
  if (plans.length !== 1 || !details.length) return null
  const anchor = plans[0]
  const columns = new Uint16Array(w),
    rows = new Uint16Array(h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) {
        columns[x]++
        rows[y]++
      }
  const edge = (arr, mid, min, step) => {
    for (let i = Math.round(mid); i >= 0 && i < arr.length; i += step) if (arr[i] >= min) return i
    return step === 1 ? arr.length : 0
  }
  const x = edge(columns, anchor.x, h * 0.7, -1),
    right = edge(columns, anchor.x, h * 0.7, 1)
  const y = edge(rows, anchor.y, w * 0.72, -1),
    bottom = edge(rows, anchor.y, w * 0.72, 1)
  if (
    right - x < w * 0.24 ||
    bottom - y < h * 0.24 ||
    details.some((t) => t.x > x && t.x < right && t.y > y && t.y < bottom)
  )
    return null
  return { x: x + 3, y: y + 3, w: right - x - 6, h: bottom - y - 6 }
}

export function analyzeSheet(canvas, items, viewport) {
  const heightLabels = new Set()
  const sheetHeights = readSheetHeights(items, 'PDF', heightLabels)
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  const raster = drawingMask(image),
    frame = planPanel(raster, items, viewport)
  const labels = pdfLabels(items.filter((item) => !heightLabels.has(item)), viewport).filter(
    (t) => !frame || (t.x > frame.x && t.x < frame.x + frame.w && t.y > frame.y && t.y < frame.y + frame.h),
  )
  let references = readDimensions(raster, labels, 'PDF').filter(
    (r) =>
      !frame ||
      [r.a, r.b].every(
        (t) => t.x >= frame.x && t.x <= frame.x + frame.w && t.y >= frame.y && t.y <= frame.y + frame.h,
      ),
  )
  // Prefer long dimensions. Short labels beside dense rack details are easy
  // to associate with the wrong tick, especially a chain of equal bay widths.
  const long = references.filter(
    (r) => parseLength(r.label) >= 2 && Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) >= 90,
  )
  const longest = Math.max(0, ...long.map((r) => parseLength(r.label)))
  const primary = long.filter((r) => parseLength(r.label) >= longest * 0.3)
  if (primary.length >= 3) references = primary
  else if (long.length >= 2) references = long
  if (frame) {
    for (const r of references)
      for (const q of [r.a, r.b]) {
        q.x -= frame.x
        q.y -= frame.y
      }
    const crop = document.createElement('canvas')
    crop.width = frame.w
    crop.height = frame.h
    crop.getContext('2d').drawImage(canvas, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h)
    canvas = crop
  }
  const marks = labels.map((t) => ({ ...t, x: t.x - (frame?.x || 0), y: t.y - (frame?.y || 0) }))
  return { canvas, frame, references, marks, sheetHeights, labels: [...new Set(labels.map((t) => t.label))].slice(0, 30) }
}

// Colored CAD rails are often broken at every upright. Connect short interruptions,
// pair parallel rails of the same color, and ignore open-ended striping.
export function coloredRows({ data, width: w, height: h }, refs = []) {
  const largest = Math.max(w, h),
    maxGap = Math.round(largest * 0.009),
    minimum = largest * 0.095
  const racks = []
  const black = new Uint8Array(w * h),
    colors = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const j = i * 4,
      r = data[j],
      g = data[j + 1],
      b = data[j + 2]
    if (Math.max(r, g, b) < 160) black[i] = 1
    if (g - r > 80 && g - b > 80) colors[i] = 1
    else if (r - g > 55 && g - b > 35) colors[i] = 2
    else if (b - r > 90 && b - g > 65) colors[i] = 3
  }
  for (const vertical of [true, false]) {
    const across = vertical ? w : h,
      along = vertical ? h : w
    const at = (a, b) => (vertical ? b * w + a : a * w + b)
    const rails = []
    for (let a = 0; a < across; a++) {
      let start = -1,
        end = 0,
        color = 0,
        count = 0
      for (let b = 0; b <= along; b++) {
        const cur = b === along ? 0 : colors[at(a, b)]
        if (start >= 0 && (b - end > maxGap || b === along)) {
          if (end - start > minimum && count > 0.68 * (end - start)) {
            const last = rails.findLast(
              (l) =>
                l.color === color &&
                a - l.pos <= 3 &&
                Math.abs(start - l.start) < maxGap &&
                Math.abs(end - l.end) < maxGap,
            )
            if (last) last.pos = a
            else rails.push({ pos: a, start, end, color })
          }
          start = -1
          count = 0
        }
        if (cur && (start === -1 || cur === color)) {
          if (start === -1) {
            start = b
            color = cur
          }
          end = b
          count++
        }
      }
    }
    const pairs = []
    for (let i = 0; i < rails.length - 1; i++) {
      const a = rails[i],
        b = rails[i + 1],
        wide = b.pos - a.pos
      if (
        a.color !== b.color ||
        wide < 4 ||
        wide > largest * 0.024 ||
        Math.abs(a.start - b.start) > maxGap ||
        Math.abs(a.end - b.end) > maxGap
      )
        continue
      const height = a.end - a.start
      let ties = 0
      for (let n = a.start - 5; n <= a.end + 5; n++) {
        let crossed = 0
        for (let x = a.pos + 1; x < b.pos; x++) if (colors[at(x, n)]) crossed++
        if (crossed > wide * 0.5) ties++
      }
      if (a.color === 3 && ties < 3) continue
      pairs.push({ a, b, wide, height })
      i++
    }
    for (const { a, b, wide, height } of pairs) {
      if (!pairs.some((t) => t.a !== a && t.a.color === a.color && Math.abs(t.wide - wide) < 4)) continue
      racks.push({
        ...(vertical
          ? { x: a.pos, y: a.start, w: wide, h: height }
          : { x: a.start, y: a.pos, w: height, h: wide }),
        material: 'Stocked rack',
        loss: 9,
      })
    }
  }
  if (racks.length < 4 || racks.length > 60) return null
  const box = bounds(racks.flatMap(rectPoints))
  if (box.w < w * 0.22 || box.h < h * 0.22) return null
  // Estimate the enclosing walls from the densest lines outside the rack field.
  const peak = (vertical, from, to, lo, hi, min) => {
    let peak = null
    for (let i = Math.max(0, Math.ceil(from)); i <= Math.min((vertical ? w : h) - 1, Math.floor(to)); i++) {
      const axis = vertical ? 'x' : 'y'
      if (refs.some((r) => Math.abs(r.a[axis] - i) < 4 && Math.abs(r.b[axis] - i) < 4)) continue
      let score = 0
      for (let j = Math.ceil(lo); j < hi; j++) score += black[vertical ? j * w + i : i * w + j]
      const edge = vertical ? 0.94 + (0.06 * (i - from)) / (to - from) : 1
      if (score > min && (!peak || peak.score < score * edge)) peak = { pos: i, score: score * edge }
    }
    return peak?.pos
  }
  const x = peak(true, box.x - w * 0.09, box.x, box.y, box.y + box.h, box.h * 0.2)
  const right = peak(true, box.x + box.w, box.x + box.w + w * 0.09, box.y, box.y + box.h, box.h * 0.2)
  const y = peak(false, box.y - h * 0.09, box.y, box.x, box.x + box.w, box.w * 0.36)
  const bottom = peak(false, box.y + box.h, box.y + box.h + h * 0.2, box.x, box.x + box.w, box.w * 0.52)
  if ([x, right, y, bottom].some((v) => v == null)) return { racks }
  const outline = rectPoints({ x, y, w: right - x, h: bottom - y })
  return { racks, outline, black }
}

export function omitDimensionLines(suggestions, refs, w, h) {
  if (!refs.length || !suggestions?.walls?.length) return suggestions
  const walls = suggestions.walls.filter(
    (l) =>
      !refs.some((r) => {
        const [u, v] = Math.abs(r.a.x - r.b.x) > Math.abs(r.a.y - r.b.y) ? ['x', 'y'] : ['y', 'x']
        return (
          Math.abs(l.a[v] - r.a[v]) < 5 &&
          Math.abs(l.b[v] - r.b[v]) < 5 &&
          Math.min(l.a[u], l.b[u]) < Math.max(r.a[u], r.b[u]) &&
          Math.max(l.a[u], l.b[u]) > Math.min(r.a[u], r.b[u])
        )
      }),
  )
  if (walls.length === suggestions.walls.length) return suggestions
  if (suggestions.enclosed) return { ...suggestions, walls }
  const points = [...walls.flatMap((l) => [l.a, l.b]), ...suggestions.racks.flatMap(rectPoints)]
  const b = points.length ? bounds(points) : null
  return {
    ...suggestions,
    walls,
    outline: b && b.w > w * 0.3 && b.h > h * 0.3 ? rectPoints(b) : suggestions.outline,
  }
}
// Older imports can have the sheet border as the suggested floor. Only
// revisit the original automatic outline, never a traced or planned floor.
function canRecheck(p) {
  const old = p.suggestions
  return (
    !p.ppm &&
    !p.aps.length &&
    !p.walls.length &&
    !p.racks.length &&
    !p.omit?.length &&
    !p.zones?.length &&
    !old?.boundary &&
    !old?.rooms?.length &&
    !old?.zones?.length &&
    !old?.omit?.length &&
    !p.planPanel &&
    !old?.ai &&
    !old?.enclosed &&
    old?.racks?.length >= 4 &&
    JSON.stringify(old.outline) === JSON.stringify(p.outline)
  )
}
export function refineUnscaled(p, pixels) {
  if (!canRecheck(p)) return p
  const field = monochromeFloor(pixels, p.suggestions)
  if (!field || p.rooms.some((r) => !inside(r, field.outline))) return p
  const suggestions = omitDimensionLines(field, p.references || [], p.w, p.h)
  for (const r of suggestions.racks) Object.assign(r, rackStyle(p.cfg))
  return { ...p, suggestions, outline: field.outline }
}
export async function recheckDrawing(p) {
  if (!p.image || !canRecheck(p) || Math.max(p.w, p.h) > 4096) return p
  const image = new Image()
  image.src = p.image
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = p.w
  canvas.height = p.h
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0, p.w, p.h)
  return refineUnscaled(p, ctx.getImageData(0, 0, p.w, p.h))
}

export function sheetFeatures(canvas, suggestions, refs, marks = []) {
  const w = canvas.width,
    h = canvas.height
  const pixels = canvas.getContext('2d').getImageData(0, 0, w, h)
  const field = coloredRows(pixels, refs)
  if (!field) return omitDimensionLines(monochromeFloor(pixels, suggestions) || suggestions, refs, w, h)
  if (!field.outline) return { ...suggestions, racks: field.racks }
  const { black, outline, racks } = field,
    box = bounds(outline)
  const walls = []
  const minimum = Math.max(36, Math.round(Math.max(box.w, box.h) * 0.044))
  for (const vertical of [true, false]) {
    const [u, v] = vertical ? ['y', 'x'] : ['x', 'y']
    const start = box[u] + 6,
      end = box[u] + (vertical ? box.h : box.w) - 6
    for (let i = box[v] + 9; i < box[v] + (vertical ? box.w : box.h) - 8; i++) {
      let first = -1,
        last
      for (let j = start; j <= end; j++) {
        if (black[vertical ? j * w + i : i * w + j]) {
          if (first < 0) first = j
          last = j
        }
        if (first < 0 || (j - last <= 2 && j !== end)) continue
        if (
          last - first >= minimum &&
          !refs.some((r) => Math.abs(r.a[v] - i) < 4 && Math.abs(r.b[v] - i) < 4)
        ) {
          const match = walls.find(
            (q) =>
              q.vertical === vertical && Math.abs(q.a[v] - i) < 7 && q.a[u] < last + 5 && q.b[u] > first - 5,
          )
          if (match) {
            match.a[u] = Math.min(first, match.a[u])
            match.b[u] = Math.max(last, match.b[u])
          } else
            walls.push({
              a: { [u]: first, [v]: i },
              b: { [u]: last, [v]: i },
              vertical,
              material: 'Drywall',
              loss: 3,
            })
        }
        first = -1
      }
    }
  }
  const solid = walls.filter((r) => {
    const [u, v] = r.vertical ? ['y', 'x'] : ['x', 'y']
    const len = r.b[u] - r.a[u]
    if (marks.some((m) => m[u] >= r.a[u] && m[u] <= r.b[u] && Math.abs(m[v] - r.a[v]) < m.h * 0.75))
      return false
    if (
      refs.some((t) => Math.abs(t.a[v] - r.a[v]) < 4 || Math.abs(t.b[v] - r.a[v]) < 4) &&
      len < minimum * 1.45
    )
      return false
    return (
      walls.filter(
        (t) =>
          t.vertical === r.vertical &&
          Math.abs(t.a[v] - r.a[v]) < 4 &&
          Math.abs(t.b[u] - t.a[u] - len) < len * 0.28,
      ).length < 3
    )
  })
  return { outline, racks, walls: solid.slice(0, 80).map(({ vertical, ...wall }) => wall) }
}

export function applyDrawingEvidence(p, sheet) {
  if (sheet.sheetHeights) p.sheetHeights = sheet.sheetHeights
  p.references = sheet.references
  p.dimensionLabels = sheet.labels.filter((label) => parseLength(label))
  p.planPanel = !!sheet.frame
  const evidence = scaleEvidence(p)
  if (evidence?.auto) {
    p.ppm = evidence.ppm
    p.source = 'PDF dimensions · ' + evidence.group.length + ' checks'
  }
}
