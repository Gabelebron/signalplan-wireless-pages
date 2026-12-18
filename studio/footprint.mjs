import { bounds, rectPoints, inBox } from './engine.mjs'

// Find a large connected floor inside a sheet, including drawings where dock
// doors and line-weight changes interrupt the outline. Page frames, legends,
// and long interior rails must not define the work area by themselves.
export function enclosedFloor({ mask, width: w, height: h }) {
  const xs = new Uint32Array(w),
    ys = new Uint32Array(h)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++)
      if (mask[i]) {
        xs[x]++
        ys[y]++
      }
  function pairs(counts, span) {
    const n = counts.length,
      peaks = []
    const sorted = Array.from(counts.keys())
      .filter(
        (i) => counts[i] > span * 0.36 && !(counts[i] >= span * 0.91 && Math.min(i, n - i) <= n * 0.075),
      )
      .sort((i, j) => counts[j] - counts[i])
    for (const i of sorted) {
      if (peaks.every((j) => Math.abs(i - j) > Math.max(4, n * 0.009))) peaks.push(i)
      if (peaks.length === 24) break
    }
    const result = []
    for (const lo of peaks) for (const hi of peaks) if (hi - lo > n * 0.41) result.push([lo, hi])
    return result
  }
  const columns = pairs(xs, h),
    rows = pairs(ys, w)
  if (!columns.length || !rows.length) return null
  const support = (axis, lo, hi, vertical) => {
    let ink = 0
    for (let j = lo; j <= hi; j++) {
      const idx = vertical ? j * w + axis : axis * w + j
      const stride = vertical ? 1 : w
      if (mask[idx] || mask[idx - stride] || mask[idx + stride]) ink++
    }
    return ink / (hi - lo + 1)
  }
  let best
  for (const [x, right] of columns)
    for (const [y, bottom] of rows) {
      const fraction = ((right - x) * (bottom - y)) / (w * h)
      if (fraction < 0.29 || (best && fraction <= best.score)) continue
      const supports = [
        support(x, y, bottom, true),
        support(right, y, bottom, true),
        support(y, x, right, false),
        support(bottom, x, right, false),
      ]
      if (Math.min(...supports) < 0.55 || supports.filter((v) => v > 0.8).length < 2) continue
      // A separate title or legend can span most of the page. Require
      // connected corners, allowing one corner to be open or recessed.
      const dx = Math.ceil((right - x) * 0.06),
        dy = Math.ceil((bottom - y) * 0.06)
      let corners = 0
      for (const side of [x, right])
        for (const edge of [y, bottom]) {
          if (
            support(side, Math.max(y, edge - dy), Math.min(bottom, edge + dy), true) > 0.45 &&
            support(edge, Math.max(x, side - dx), Math.min(right, side + dx), false) > 0.45
          )
            corners++
        }
      if (corners < 3) continue
      const score = (fraction * supports.reduce((n, v) => n + v, 0)) / 4
      if (!best || score > best.score) best = { score, box: { x, y, w: right - x, h: bottom - y } }
    }
  return best?.box || null
}

// Find pairs of parallel rails with cross ties. Check the interior of each
// strip separately so a set of narrow shelf rows cannot become one solid box.
function scanRails(raster, box, vertical) {
  const { mask, width } = raster
  const major = Math.max(box.w, box.h)
  const low = vertical ? box.y : box.x,
    high = low + (vertical ? box.h : box.w)
  const start = vertical ? box.x : box.y,
    end = start + (vertical ? box.w : box.h)
  const ink = (a, b) => mask[vertical ? b * width + a : a * width + b]
  const tolerance = Math.max(3, Math.round(major * 0.002))
  const minLength = Math.max(36, major * 0.049)
  const lines = []
  for (let i = start + tolerance; i <= end - tolerance; i++) {
    let first = -1,
      last = 0
    for (let j = low; j <= high; j++) {
      if (ink(i, j)) {
        if (first < 0) first = j
        last = j
      }
      if (first < 0 || (j - last <= Math.max(1, tolerance / 2) && j !== high)) continue
      if (last - first > minLength) {
        const prev = lines.findLast(
          (line) =>
            i - line.pos < 4 && Math.abs(line.lo - first) < tolerance && Math.abs(line.hi - last) < tolerance,
        )
        if (prev) prev.pos = i
        else lines.push({ pos: i, lo: first, hi: last })
      }
      first = -1
    }
    if (lines.length > 1100) return { racks: [], lines: [] }
  }
  const nearby = (a, b) => Math.abs(a.lo - b.lo) <= tolerance && Math.abs(a.hi - b.hi) <= tolerance
  const strips = []
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]
    for (let k = i + 1; k < lines.length; k++) {
      const b = lines[k],
        span = b.pos - a.pos
      if (span > Math.min((a.hi - a.lo) / 4, major * 0.038)) break
      if (span < 5 || !nearby(a, b)) continue
      let ties = 0,
        capLo = false,
        capHi = false,
        prev = -Infinity
      for (let j = a.lo - tolerance; j <= a.hi + tolerance; j++) {
        let dark = 0
        for (let q = a.pos + 1; q < b.pos; q++) if (ink(q, j)) dark++
        if (dark < 0.76 * (span - 1)) continue
        if (Math.abs(j - a.lo) <= tolerance) capLo = true
        else if (Math.abs(j - a.hi) <= tolerance) capHi = true
        else if (j - prev >= tolerance) ties++
        prev = j
      }
      if ((capLo && capHi && ties >= 2) || (ties >= 10 && a.hi - a.lo > 10 * span))
        strips.push({ ...a, far: b.pos, ties })
      break
    }
  }
  const groups = []
  for (const strip of strips) {
    const prev = groups.findLast(
      (r) =>
        nearby(r, strip) && strip.pos - r.far <= Math.min(major * 0.0045, (strip.far - strip.pos) * 0.68),
    )
    if (prev && strip.far - prev.pos < Math.min(major * 0.04, (strip.hi - strip.lo) * 0.29))
      prev.far = strip.far
    else groups.push({ ...strip })
  }
  const racks = groups
    .filter(
      (a) =>
        (a.ties >= 5 && a.hi - a.lo > 6 * (a.far - a.pos)) ||
        groups.some(
          (b) =>
            a !== b &&
            nearby(a, b) &&
            Math.abs(b.far - b.pos - (a.far - a.pos)) < Math.max(tolerance, (a.far - a.pos) * 0.3),
        ),
    )
    .map((a) => ({
      ...(vertical
        ? { x: a.pos, y: a.lo, w: a.far - a.pos, h: a.hi - a.lo }
        : { x: a.lo, y: a.pos, w: a.hi - a.lo, h: a.far - a.pos }),
      material: 'Stocked rack',
      loss: 9,
    }))
  return { racks, lines }
}

// Multiple internal rails can yield nested boxes. Keep each physical row
// once, including slim adjoining rails, without joining across a clear aisle.
function distinctRacks(rows) {
  const kept = []
  for (const r of rows.sort((a, b) => b.w * b.h - a.w * a.h)) {
    const overlap = kept.find((o) => {
      const w = Math.min(o.x + o.w, r.x + r.w) - Math.max(o.x, r.x)
      const h = Math.min(o.y + o.h, r.y + r.h) - Math.max(o.y, r.y)
      return w > 0 && h > 0 && w * h > r.w * r.h * 0.35
    })
    if (!overlap) kept.push(r)
    else if (Math.abs(r.x - overlap.x) < 4 && Math.abs(r.w - overlap.w) < 10 && r.w > r.h)
      Object.assign(overlap, bounds([...rectPoints(overlap), ...rectPoints(r)]))
    else if (Math.abs(r.y - overlap.y) < 4 && Math.abs(r.h - overlap.h) < 10 && r.h > r.w)
      Object.assign(overlap, bounds([...rectPoints(overlap), ...rectPoints(r)]))
  }
  return kept.slice(0, 60)
}

// At reduced resolution closely spaced shelves can become a dense grid.
// Require a contiguous, rectangular field of ink with lines along both
// axes. Never fill the spaces between individually detected rack runs.
function denseBanks(raster, box, racks) {
  const { width, mask } = raster
  const cell = Math.max(6, Math.round(Math.max(box.w, box.h) / 170))
  const cols = Math.floor(box.w / cell),
    rows = Math.floor(box.h / cell)
  const filled = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let sum = 0
      const start = (box.y + y * cell) * width + box.x + x * cell
      for (let i = 0; i < cell; i++) for (let j = 0; j < cell; j++) sum += mask[start + i * width + j]
      if (sum > cell * cell * 0.37) filled[y * cols + x] = 1
    }
  const result = []
  for (let index = 0; index < filled.length; index++) {
    if (!filled[index]) continue
    const component = [index]
    filled[index] = 0
    let left = cols,
      right = 0,
      top = rows,
      bottom = 0
    for (const pos of component) {
      const x = pos % cols,
        y = Math.floor(pos / cols)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      for (const next of [pos - cols, pos + cols, x > 0 ? pos - 1 : -1, x + 1 < cols ? pos + 1 : -1]) {
        if (!filled[next]) continue
        filled[next] = 0
        component.push(next)
      }
    }
    const w = (right - left + 1) * cell,
      h = (bottom - top + 1) * cell
    if (w < cell * 4 || h < cell * 4 || component.length < 30 || component.length * cell ** 2 < w * h * 0.7)
      continue
    const x = box.x + left * cell,
      y = box.y + top * cell
    const overlaps = racks.filter((r) => r.x < x + w && r.x + r.w > x && r.y < y + h && r.y + r.h > y)
    if (overlaps.length > 1) continue
    const across = new Uint16Array(w),
      along = new Uint16Array(h)
    for (let i = 0; i < h; i++)
      for (let j = 0; j < w; j++)
        if (mask[(y + i) * width + x + j]) {
          across[j]++
          along[i]++
        }
    if (
      across.filter((v) => v > h * 0.46).length < w * 0.24 ||
      along.filter((v) => v > w * 0.46).length < h * 0.24
    )
      continue
    const field = { x, y, w, h }
    if (overlaps.length) {
      const row = overlaps[0]
      if (row.w * row.h < w * h && Math.abs(row.x - x) < cell && Math.abs(row.w - w) < cell * 2)
        Object.assign(row, field)
    } else result.push({ ...field, material: 'Stocked rack', loss: 9 })
  }
  return result
}

function partitions(raster, box, axes, racks) {
  const walls = []
  const margin = Math.max(5, Math.max(box.w, box.h) * 0.003)
  for (const [vertical, axis] of axes) {
    const [u, v, length, thick] = vertical ? ['y', 'x', 'h', 'w'] : ['x', 'y', 'w', 'h']
    const { mask, width: w } = raster
    for (const { pos, lo, hi } of axis.lines) {
      if (pos - box[v] < margin || box[v] + box[thick] - pos < margin) continue
      if (
        racks.some(
          (r) =>
            pos >= r[v] - margin &&
            pos <= r[v] + r[thick] + margin &&
            Math.min(hi, r[u] + r[length]) - Math.max(lo, r[u]) > 0.4 * (hi - lo),
        )
      )
        continue
      // Discard thin annotations, repeated shelf faces and dense hatching.
      const span = hi - lo
      const repeat = axis.lines.filter(
        (other) =>
          Math.abs(other.lo - lo) < margin &&
          Math.abs(other.hi - hi) < margin &&
          Math.abs(other.pos - pos) > margin &&
          Math.abs(other.pos - pos) < box[thick] * 0.14,
      )
      if (repeat.length >= 3 && span < box[length] * 0.36) continue
      let solid = 0,
        dark = 0
      const pad = Math.ceil(margin * 0.85)
      for (let d = -pad; d <= pad; d++) {
        let count = 0
        for (let j = lo; j <= hi; j++) count += mask[vertical ? j * w + pos + d : (pos + d) * w + j]
        if (count > span * 0.68) solid++
        dark += count
      }
      if (solid < 2 || dark > span * (2 * pad + 1) * 0.5) continue
      const prev = walls.find(
        (l) =>
          Math.abs(l.a[v] - pos) < margin &&
          Math.abs(l.b[v] - pos) < margin &&
          l.a[u] < hi + margin &&
          l.b[u] > lo - margin,
      )
      if (prev) {
        prev.a[u] = Math.min(lo, prev.a[u])
        prev.b[u] = Math.max(hi, prev.b[u])
        continue
      }
      walls.push({ a: { [u]: lo, [v]: pos }, b: { [u]: hi, [v]: pos }, material: 'Drywall', loss: 3 })
    }
  }
  // Retain partitions attached to a wall or perimeter at either endpoint.
  const near = (q, l) =>
    q.x >= l.a.x - margin && q.x <= l.b.x + margin && q.y >= l.a.y - margin && q.y <= l.b.y + margin
  return walls
    .filter((l) =>
      [l.a, l.b].some(
        (q) =>
          q.x - box.x < margin ||
          box.x + box.w - q.x < margin ||
          q.y - box.y < margin ||
          box.y + box.h - q.y < margin ||
          walls.some((o) => o !== l && near(q, o)),
      ),
    )
    .sort((a, b) => b.b.x - b.a.x + b.b.y - b.a.y - (a.b.x - a.a.x + a.b.y - a.a.y))
    .slice(0, 80)
}

export function monochromeFloor(image, suggestions) {
  if (!suggestions || suggestions.ai || !(suggestions.racks?.length >= 4)) return null
  const { data, width, height } = image
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) {
    const k = i * 4
    if (data[k + 3] > 80 && Math.max(data[k], data[k + 1], data[k + 2]) < 185) mask[i] = 1
  }
  const raster = { mask, width, height }
  const box = enclosedFloor(raster)
  if (!box) return null
  const old = suggestions.racks
  if (old.filter((r) => inBox({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, box)).length < old.length * 0.85)
    return null
  const axes = [true, false].map((vertical) => [vertical, scanRails(raster, box, vertical)])
  const racks = distinctRacks(axes.flatMap(([, axis]) => axis.racks))
  if (racks.length < Math.max(5, old.length * 0.5)) return null
  const field = bounds(racks.flatMap(rectPoints))
  if (field.w * field.h < 0.1 * box.w * box.h) return null
  racks.push(...denseBanks(raster, box, racks).slice(0, Math.max(0, 60 - racks.length)))
  const walls = partitions(raster, box, axes, racks)
  return { outline: rectPoints(box), walls, racks, enclosed: true }
}
