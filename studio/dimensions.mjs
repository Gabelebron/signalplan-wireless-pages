import { distance, inside } from './engine.mjs'
import { fromFeet } from './units.mjs'
import { areaScale } from './area-scale.mjs'
import { verifiedMissingScale } from './line-check.mjs'

// Require a length unit. Drawing IDs, areas, grid numbers, ratios and room numbers are not lengths.
export function parseLength(label) {
  if (typeof label !== 'string' || label.length > 48) return null
  const t = label
    .trim()
    .toLowerCase()
    .replace(/[″“”]/g, '"')
    .replace(/[′‘’]/g, "'")
    .replace(/''/g, '"')
    .replace(/[–−—]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
  const metric = t.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m|meters?|metres?)$/)
  if (metric) {
    const value = +metric[1] / ({ mm: 1000, cm: 100 }[metric[2]] || 1)
    return value > 0 && value <= 5000 ? value : null
  }
  const m = t.match(
    /^(?:(\d+(?:\.\d+)?)\s*(?:'|ft\.?|feet|foot))?(?:\s*-?\s*(\d+(?:\.\d+)?)(?:[ -]+(\d+)\s*\/\s*(\d+))?\s*(?:"|in\.?|inches|inch))?$/,
  )
  if (!m || (!m[1] && t.startsWith('-'))) return null
  const fraction = m[3] ? +m[3] / +m[4] : 0
  const inches = +(m[2] || 0) + fraction
  if (!(fraction < 1) || (m[1] && inches >= 12)) return null
  const value = fromFeet(+(m[1] || 0) + inches / 12)
  return value > 0 && value <= 5000 ? value : null
}

// Work in the rendered page coordinates, including the crop box and page rotation.
export function pdfLabels(items, viewport) {
  const [a, b, c, d, e, f] = viewport.transform
  const scale = Math.hypot(a, b)
  const labels = []
  let run
  function flush() {
    if (run && parseLength(run.label)) {
      const { label, x, y, dx, dy, h, w } = run
      labels.push({
        label,
        x: x + (dx * w) / 2 + dy * h * 0.36,
        y: y + (dy * w) / 2 - dx * h * 0.36,
        h,
        w,
        vertical: Math.abs(dy) > 0.95,
      })
    }
    run = null
  }
  for (const t of items) {
    const label = t.str?.trim()
    if (!label) continue
    if (label.length > 48 || !t.transform) {
      flush()
      continue
    }
    const [u, v, , , tx, ty] = t.transform
    const size = Math.hypot(u, v) * scale
    if (!size) continue
    const dx = (a * u + c * v) / size,
      dy = (b * u + d * v) / size
    if (Math.min(Math.abs(dx), Math.abs(dy)) > 0.08) {
      flush()
      continue
    }
    const x = a * tx + c * ty + e,
      y = b * tx + d * ty + f
    const h = t.height * scale || size,
      w = t.width * scale
    if (
      run &&
      (Math.hypot(run.x + run.dx * run.w - x, run.y + run.dy * run.w - y) > 0.55 * h ||
        run.dx * dx + run.dy * dy < 0.99 ||
        run.label.length + label.length > 48)
    )
      flush()
    if (run) {
      run.label += label
      run.w = Math.hypot(x - run.x, y - run.y) + w
    } else run = { label, x, y, dx, dy, w, h }
    if (t.hasEOL) flush()
  }
  flush()
  return labels.filter((t) => t.h >= 3 && t.h < 120 && t.w > 1).slice(0, 300)
}

export function drawingMask({ data, width, height }) {
  const mask = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < mask.length; i++, j += 4)
    if (data[j + 3] > 80 && data[j] + data[j + 1] + data[j + 2] < 680) mask[i] = 1
  return { mask, width, height }
}

// Follow the dimension stroke on BOTH sides of the text. A long wall alone is
// insufficient evidence. Check for extension marks at both ends and centering.
export function matchLabel(raster, label, origin = 'PDF') {
  if (!parseLength(label.label)) return null
  return traceDimension(raster, label, origin)
}
export function traceDimension(raster, label, origin) {
  const { mask, width, height } = raster
  const { vertical, h, w } = label
  const along = vertical ? height : width,
    across = vertical ? width : height
  const middle = Math.round(vertical ? label.y : label.x),
    base = Math.round(vertical ? label.x : label.y)
  const ink = (u, v) =>
    u >= 0 && v >= 0 && u < along && v < across && mask[vertical ? u * width + v : v * width + u]
  const minArm = Math.max(7, Math.round(h * 0.55)),
    skip = Math.round(w / 2 + Math.max(1, h * 0.08))
  const tick = Math.max(3, Math.round(h * 0.32)),
    gap = Math.max(2, Math.round(h * 0.16))
  if (!(h >= 3 && h <= 120 && w > 1 && w < along)) return null
  function trace(row, dir) {
    let blank = 0,
      last = 0,
      count = 0
    const marks = []
    for (let k = skip; k < along; k++) {
      const u = middle + dir * k
      if (u < 1 || u >= along - 1) break
      if (!ink(u, row)) {
        if (++blank > (count ? gap : Math.round(h * 0.85))) break
        continue
      }
      count++
      blank = 0
      last = k
      if (k - skip < minArm || marks.length >= 16) continue
      if (!(ink(u, row - 2) || ink(u, row + 2))) continue
      let above = 0,
        below = 0
      for (let j = 1; j <= tick; j++) {
        if (ink(u, row - j)) above++
        if (ink(u, row + j)) below++
      }
      if (Math.max(above, below) < tick * 0.8 || Math.min(above, below) < tick * 0.35) continue
      const prev = marks.at(-1)
      if (prev && k - prev.end <= 2) prev.end = k
      else marks.push({ start: k, end: k })
    }
    if (count < minArm || count < 0.78 * (last - skip)) return []
    return marks
      .filter((m) => m.end - m.start <= Math.max(7, h * 0.6))
      .map((m) => Math.round((m.start + m.end) / 2))
  }
  let best
  for (let delta = 0; delta <= Math.ceil(h * 1.8); delta++)
    for (const dir of delta ? [1, -1] : [1]) {
      const row = base + delta * dir
      if (row < 0 || row >= across) continue
      const left = trace(row, -1)
      if (!left.length) continue
      const right = trace(row, 1)
      for (const l of left)
        for (const r of right) {
          const span = l + r,
            off = Math.abs(l - r)
          if (span < Math.max(55, 3 * h) || off > Math.max(5, Math.min(span * 0.055, h * 0.85))) continue
          const score = off / h + (delta / h) * 0.23 + (span / along) * 0.08
          if (best && score >= best.score) continue
          const point = (u) => (vertical ? { x: row, y: u } : { x: u, y: row })
          best = { score, ref: { label: label.label, a: point(middle - l), b: point(middle + r), origin } }
        }
    }
  return best?.ref || null
}

export function uniqueReferences(refs) {
  const result = []
  for (const ref of refs) {
    if (!ref || !parseLength(ref.label)) continue
    const size = distance(ref.a, ref.b)
    if (size < 30 || size / parseLength(ref.label) > 1e6) continue
    const same = (a, b) => distance(a, b) < Math.max(5, 0.025 * size)
    if (result.some((o) => (same(o.a, ref.a) && same(o.b, ref.b)) || (same(o.b, ref.a) && same(o.a, ref.b))))
      continue
    result.push(ref)
  }
  return result.sort((a, b) => distance(b.a, b.b) - distance(a.a, a.b)).slice(0, 32)
}
export function readDimensions(raster, labels, origin) {
  return uniqueReferences(
    labels.slice(0, 150).map((t) => {
      // The text on a vertical dimension line is often printed horizontally.
      const candidates = [matchLabel(raster, t, origin)]
      if (!candidates[0] || (t.w < t.h * 3 && distance(candidates[0].a, candidates[0].b) > t.w * 10))
        candidates.push(matchLabel(raster, { ...t, w: t.h, vertical: !t.vertical }, origin))
      return candidates.find((ref) => {
        if (!ref) return false
        const horizontal = ref.a.y === ref.b.y
        const [u, v] = horizontal ? ['x', 'y'] : ['y', 'x']
        // Never associate one label with several consecutive dimension bays.
        return !labels.some(
          (other) =>
            other !== t &&
            other[u] > ref.a[u] + 3 &&
            other[u] < ref.b[u] - 3 &&
            Math.abs(other[v] - t[v]) < t.h * 0.72,
        )
      })
    }),
  )
}

// A scanned plan may have many short, independently dimensioned aisles, and
// a few missing decimal points. Score them in pixels, where the endpoint
// rounding error occurs. Never promote this estimate to automatic calibration.
function scanConsensus(refs, p) {
  const outline = p.suggestions?.boundary || p.outline
  if (!outline?.length) return null
  // OCR has measured endpoints on the original raster. Do not let extra
  // generated readings either swamp the measured group or create agreement.
  const candidates = uniqueReferences(
    refs.filter(
      (r) =>
        r.origin === 'OCR' &&
        r.span >= 48 &&
        inside({ x: (r.a.x + r.b.x) / 2, y: (r.a.y + r.b.y) / 2 }, outline),
    ),
  )
  if (candidates.length < 4) return null
  const matches = (r, scale) => Math.abs(r.span - parseLength(r.label) * scale) <= 1.25 + r.span * 0.018
  const median = (group) => {
    const values = group.map((r) => r.ppm).sort((a, b) => a - b)
    return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
  }
  const best = candidates
    .map((base) => candidates.filter((r) => matches(r, base.ppm)))
    .sort((a, b) => b.length - a.length)[0]
  const group = candidates.filter((r) => matches(r, median(best)))
  if (group.length < 4 || group.length < candidates.length * 0.65) return null
  const vertical = group.filter((r) => Math.abs(r.b.x - r.a.x) < 0.08 * r.span)
  const horizontal = group.filter((r) => Math.abs(r.b.y - r.a.y) < 0.08 * r.span)
  if (!vertical.length || !horizontal.length || horizontal.length + vertical.length !== group.length)
    return null
  // Matching labels on only one symbol or a repeated string of the same
  // dimension are not an independent measurement of the floor.
  if (Math.max(...group.map((r) => r.span)) < 1.2 * Math.min(...group.map((r) => r.span))) return null
  if (!group.some((a) => group.some((b) => distance(a.a, b.a) > 0.15 * Math.max(p.w, p.h)))) return null
  const scale = median(group)
  if (!group.every((r) => matches(r, scale)) || Math.abs(median(vertical) / median(horizontal) - 1) > 0.03)
    return null
  return group
}

// Keep import calibration strict. A planning preview may separately use a
// set of corroborated lengths, subject to explicit approval.
// A bare number is never a general length. Only consider these readings
// on traced, tick-to-tick spans. Require independent evidence on both axes.
// Keep the inference separate from explicit lengths even after a save/reload.
export function drawingSpans(p, items, origin) {
  const candidates = []
  for (const { a, b, label } of items) {
    if (typeof label !== 'string' || !/^[1-9]\d{0,2}[.,]?\d{3}$/.test(label.trim())) continue
    const n = Number(label.trim().replace(/[.,]/, ''))
    if (n > 500000) continue
    candidates.push({ a, b, origin, assumed: true, label: n + ' mm' })
  }
  const group = matchingSpans(p, uniqueReferences(candidates))
  return group || []
}
function matchingSpans(p, refs) {
  const along = (r) => (Math.abs(r.a.x - r.b.x) > Math.abs(r.a.y - r.b.y) ? 'x' : 'y')
  const size = (r) => distance(r.a, r.b)
  const scale = (r) => size(r) / parseLength(r.label)
  const distinct = []
  for (const r of refs) {
    const k = along(r),
      d = size(r)
    if (d < 65 || Math.abs(r.a[k] - r.b[k]) < 0.997 * d) continue
    // Parallel copies of the same span do not count as independent evidence.
    const ends = (t) => [Math.min(t.a[k], t.b[k]), Math.max(t.a[k], t.b[k])]
    if (distinct.some((t) => along(t) === k && ends(t).every((v, i) => Math.abs(v - ends(r)[i]) < 0.015 * d)))
      continue
    distinct.push(r)
  }
  const matches = (base) => distinct.filter((r) => scale(r) >= scale(base) && scale(r) <= scale(base) * 1.025)
  const group = distinct.map(matches).sort((a, b) => b.length - a.length)[0]
  if (!group || group.length < 4 || group.length < 0.7 * distinct.length) return
  if (new Set(group.map(along)).size !== 2 || new Set(group.map((r) => parseLength(r.label))).size < 3) return
  const longest = Math.max(...group.map(size))
  if (longest < 0.15 * Math.min(p.w, p.h) || longest < 1.5 * Math.min(...group.map(size))) return
  if (!group.some((a) => group.some((b) => distance(a.a, b.a) > 0.15 * Math.max(p.w, p.h)))) return
  if (
    distinct
      .filter((r) => !group.includes(r))
      .some((r) => matches(r).filter((t) => !group.includes(t)).length >= 3)
  )
    return
  return group
}

// Prefer printed units, then locally traced digits over model-only readings
// of the same span. Preserve original marker indices in the inspector.
export function mergeReferences(...sources) {
  const priority = (r) => (!r.assumed ? 0 : r.origin === 'OCR' ? 1 : 2)
  return uniqueReferences(sources.flat().sort((a, b) => priority(a) - priority(b)))
}
export function scaleEvidence(p) {
  if (!p.references?.length) return areaScale(p)
  const refs = (p.references || []).map((r) => ({
    ...r,
    span: distance(r.a, r.b),
    ppm: distance(r.a, r.b) / parseLength(r.label),
  }))
  const explicit = measuredScale(
    p,
    refs.filter((r) => !r.assumed),
  )
  const inferred = refs.filter((r) => r.assumed)
  if (!inferred.length) return explicit
  if (explicit?.canPreview) return { ...explicit, refs, supplemental: refs.length - explicit.group.length }
  const group = matchingSpans(p, inferred)
  const estimate = measuredScale(p, group || inferred)
  const conflict =
    !group ||
    estimate.conflict ||
    !!explicit?.refs.some(
      (r) => (r.origin === 'PDF' || r.span >= 90) && Math.abs(r.ppm / estimate.ppm - 1) > 0.04,
    )
  const checked = !conflict && estimate.blocked && verifiedMissingScale(p, estimate.group)
  return {
    ...estimate,
    checked,
    refs,
    assumed: true,
    auto: false,
    conflict,
    canPreview: !conflict && (!estimate.blocked || checked) && Math.max(p.w, p.h) / estimate.ppm < 5000,
    supplemental: refs.length - estimate.group.length,
    source: (checked ? 'Checked dimension lines · estimate' : estimate.source) + ' · assumes millimeters',
  }
}

function measuredScale(p, refs) {
  if (!refs.length) return null
  const tolerance = 0.025
  const pdf = refs.filter((r) => r.origin === 'PDF')
  const spreadOf = (arr) => Math.max(...arr.map((r) => r.ppm)) / Math.min(...arr.map((r) => r.ppm)) - 1
  const ratioOf = (arr) =>
    arr.reduce((v, r) => v + r.span, 0) / arr.reduce((v, r) => v + parseLength(r.label), 0)
  const ratioConflict = (value) => !!(p.scaleHint?.ratio && Math.abs(p.scaleHint.ppm / value - 1) > 0.04)
  const horizontal = (r) => Math.abs(r.b.x - r.a.x) > Math.abs(r.b.y - r.a.y)
  // Supplemental vision readings must not outvote a consistent two-axis PDF.
  // A disagreement within the PDF itself still needs manual review.
  const strongPDF =
    pdf.length >= 3 &&
    pdf.every((r) => r.span >= 90) &&
    pdf.some(horizontal) &&
    pdf.some((r) => !horizontal(r)) &&
    spreadOf(pdf) <= tolerance &&
    !ratioConflict(ratioOf(pdf))
  let group = []
  for (const base of refs) {
    const matches = refs.filter((r) => r.ppm >= base.ppm && r.ppm <= base.ppm * (1 + tolerance))
    if (matches.length > group.length) group = matches
  }
  const blocked =
    !!(
      p.scaleHint?.warning &&
      /variable|multiple|unscaled view|not to scale|\bN\.?T\.?S\b/i.test(p.scaleHint.warning)
    ) || !!p.variableScale
  const scan = !pdf.length && !blocked && !refs.some((r) => r.assumed) ? scanConsensus(refs, p) : null
  if (strongPDF) group = pdf
  else if (scan) group = scan
  const ppm = ratioOf(group)
  const spread = spreadOf(group)
  const conflict = (!strongPDF && !scan && group.length !== refs.length) || ratioConflict(ppm)
  const independent = group.some((r, i) =>
    group
      .slice(i + 1)
      .some(
        (t) =>
          Math.abs(t.span / r.span - 1) > 0.12 ||
          Math.abs(t.a.x - t.b.x) > Math.abs(t.a.y - t.b.y) !==
            Math.abs(r.a.x - r.b.x) > Math.abs(r.a.y - r.b.y),
      ),
  )
  const auto =
    independent &&
    !conflict &&
    !blocked &&
    group.length === refs.length &&
    group.every((r) => r.origin === 'PDF' && r.span >= 90) &&
    Math.max(p.w, p.h) / ppm < 10000
  const canPreview =
    !conflict &&
    independent &&
    Math.max(p.w, p.h) / ppm < 10000 &&
    (!!scan || group.every((r) => r.span >= 90)) &&
    (!blocked || (strongPDF && p.planPanel === true))
  const source =
    [...new Set(group.map((r) => r.origin))].join(' + ') +
    ' · ' +
    group.length +
    (group.length === 1 ? ' dimension' : ' dimensions') +
    (blocked ? ' · NTS estimate' : ' · estimate')
  return {
    refs,
    group,
    ppm,
    spread,
    conflict,
    blocked,
    auto,
    canPreview,
    source,
    scanEstimate: !!scan,
    supplemental: strongPDF || scan ? refs.length - group.length : 0,
  }
}
