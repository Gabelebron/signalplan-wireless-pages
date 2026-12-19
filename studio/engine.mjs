import { mountProfile, rackTop } from './heights.mjs?v=28'
import { fromFeet } from './units.mjs'

// Geometry is expressed in drawing pixels. Only confirmed ppm converts it to metres.
export const models = {
  'AP-635': { gain: 7, label: 'Indoor · integrated downtilt' },
  'AP-634': { gain: null, label: 'Indoor · external antenna' },
  'AP-565EX': { gain: 5.4, label: 'Outdoor · integrated omni' },
}
export const materials = {
  Drywall: 3,
  Glass: 2,
  Brick: 10,
  Concrete: 12,
  'Light rack': 4,
  'Stocked rack': 9,
  'Dense rack': 16,
}
export const defaults = {
  model: 'AP-635',
  gain: null,
  power: 13,
  client: 14,
  margin: 4,
  target: -67,
  height: 6,
  device: 1.2,
  exponent: 2.6,
  spacing: 20,
  clearance: 2,
  rackClearance: 0.8,
  rise: 5,
  slack: 3,
  cords: fromFeet(5), // Both patch cords combined, per AP run.
  patchAllowanceVersion: 1,
}
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n))
export const box = (a, b) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
})
export const rectPoints = ({ x, y, w, h }) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]
export const bounds = (points) => {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  return box({ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) })
}
export const edges = (pts) => pts.map((a, i) => ({ a, b: pts[(i + 1) % pts.length] }))
export const area = (pts) => Math.abs(edges(pts).reduce((s, { a, b }) => s + a.x * b.y - a.y * b.x, 0) / 2)
export const inBox = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
export function inside(p, outline) {
  let found = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i],
      b = outline[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) found = !found
  }
  return found
}
function side(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
}
export function crosses(a, b, line) {
  const c = line.a,
    d = line.b
  return side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0
}
export function validOutline(pts) {
  if (pts.length < 3 || area(pts) < 1) return false
  const seg = edges(pts)
  return !seg.some(
    ({ a, b }, i) =>
      distance(a, b) < 0.001 ||
      seg.some((s, j) => j > i + 1 && !(i === 0 && j === seg.length - 1) && crosses(a, b, s)),
  )
}
export function nearLine(p, { a, b }) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}
// Slab intersection charges a rack once, even when the ray enters and exits it.
export function hits(a, b, r) {
  if (
    Math.max(a.x, b.x) < r.x ||
    Math.min(a.x, b.x) > r.x + r.w ||
    Math.max(a.y, b.y) < r.y ||
    Math.min(a.y, b.y) > r.y + r.h
  )
    return false
  const dx = b.x - a.x,
    dy = b.y - a.y
  if (!dx || !dy) return true
  const l = (r.x - a.x) / dx,
    h = (r.x + r.w - a.x) / dx,
    t = (r.y - a.y) / dy,
    u = (r.y + r.h - a.y) / dy
  return Math.max(Math.min(l, h), Math.min(t, u), 0) <= Math.min(Math.max(l, h), Math.max(t, u), 1)
}
// Clip the straight AP-to-device ray to the portion at or below the rack.
// Unknown rows retain the original full loss. Spacing and cable checks still
// use the entire footprint, even when a radio path clears the top.
function blocksRack(a, b, r, start, end, top) {
  if (top == null || start == null || end == null || Math.max(start, end) <= top) return true
  if (Math.min(start, end) > top) return false
  const t = (top - start) / (end - start)
  const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  return start > top ? hits(cut, b, r) : hits(a, cut, r)
}
export function obstruction(p, a, b, start, end) {
  let loss = 0
  for (const wall of p.walls) if (crosses(a, b, wall)) loss += wall.loss
  for (const rack of p.racks)
    if (hits(a, b, rack) && blocksRack(a, b, rack, start, end, rackTop(p, rack))) loss += rack.loss
  return loss
}
export function allowed(p, q) {
  return (
    inside(q, p.outline) &&
    !p.omit.some((r) => !r.mountOnly && inBox(q, r)) &&
    !p.racks.some((r) => inBox(q, r))
  )
}
export function mountIssues(p, q, border = edges(p.outline)) {
  const notes = [],
    d = p.cfg.clearance * p.ppm
  if (!inside(q, p.outline)) notes.push('Outside coverage area')
  else if (border.some((s) => nearLine(q, s) < d)) notes.push('Near boundary')
  if (p.omit.some((r) => inBox(q, r))) notes.push('No mounting here')
  if (p.walls.some((w) => nearLine(q, w) < Math.max(0.01, d))) notes.push('Too close to a wall')
  if (
    p.racks.some(
      (r) =>
        inBox(q, r) ||
        distance(q, { x: clamp(q.x, r.x, r.x + r.w), y: clamp(q.y, r.y, r.y + r.h) }) <
          p.cfg.rackClearance * p.ppm,
    )
  )
    notes.push('Rack clearance')
  return notes
}
export function tooClose(p, a, b) {
  const min = p.cfg.spacing * 0.65 * p.ppm
  return distance(a, b) < min && distance(a, b) * 10 ** (Math.min(16, obstruction(p, a, b)) / 30) < min
}
export function checkAll(p) {
  return p.aps.map((ap) => {
    const issues = mountIssues(p, ap)
    if (p.aps.some((b) => ap !== b && tooClose(p, ap, b))) issues.push('AP spacing')
    return issues
  })
}
// Keep the physical ceiling even when a site imposes a shorter channel.
export const channelLimit = (c) =>
  Number.isFinite(c.channelLimit) && c.channelLimit > 0 ? Math.min(100, c.channelLimit) : 100
// Allow only floating-point noise when adding lengths at the exact limit.
const exceeds = (length, limit) => length - limit > 1e-8
export function runLengths(m, c, rise = c.rise) {
  const link = m + rise + c.slack,
    total = link + c.cords
  const limit = channelLimit(c)
  const remaining = Math.min(90 - link, limit - total)
  const linkOver = exceeds(link, 90)
  const channelOver = exceeds(total, limit)
  return {
    path: m,
    rise,
    link,
    total,
    remaining: Math.abs(remaining) <= 1e-8 ? 0 : remaining,
    linkOver,
    channelOver,
    status: linkOver || channelOver ? 'over' : 'ok',
  }
}
function route(p, ap, r, manual) {
  const direct = distance(r, ap) / p.ppm
  let points
  if (manual) points = [r, ...ap.via, ap]
  else {
    const x = { x: r.x, y: ap.y },
      y = { x: ap.x, y: r.y }
    const cost = (b) =>
      p.racks.filter((rack) => hits(r, b, rack) || hits(b, ap, rack)).length * 2 +
      p.walls.filter((w) => crosses(r, b, w) || crosses(b, ap, w)).length
    // Compare the two equal-length paths against the actual outline first.
    // A bend can sit inside while one leg still cuts through an exterior notch.
    const border = edges(p.outline)
    const indoors = (b) => inside(b, p.outline) && !border.some((e) => crosses(r, b, e) || crosses(b, ap, e))
    const xIn = indoors(x),
      yIn = indoors(y)
    const useX = xIn !== yIn ? xIn : cost(x) < cost(y)
    points = [r, useX ? x : y, ap]
  }
  const m = points.slice(1).reduce((s, b, i) => s + distance(points[i], b), 0) / p.ppm
  const crossing =
    p.walls.some((w) => points.slice(1).some((b, i) => crosses(points[i], b, w))) ||
    p.racks.some((rack) => points.slice(1).some((b, i) => hits(points[i], b, rack)))
  return { room: r, direct, points, manual, crossing, ...runLengths(m, p.cfg, verticalCable(p, ap)) }
}
export function cable(p, ap) {
  if (!p.ppm || !p.rooms.length) return null
  const fixed = p.rooms.find((r) => r.id === ap.room)
  if (fixed) return route(p, ap, fixed, Array.isArray(ap.via))
  // Both right-angle alternatives have the same horizontal length.
  const length = (r) => Math.abs(ap.x - r.x) + Math.abs(ap.y - r.y)
  const closest = p.rooms.reduce((best, r) => (length(r) < length(best) ? r : best))
  return route(p, ap, closest, false)
}
// Use the same complete route (including the final segment) as Finish route.
export function draftCable(p, state) {
  if (state.tool !== 'route' || !state.pending.length) return null
  const [room, ...via] = state.pending
  return cable(p, { ...p.aps[state.routeIndex], room: room.id, via })
}
// AP-635 uses its integrated 5 GHz antenna. Assume a direct-mount AP-ANT-311
// on AP-634 unless the planner specifies a net gain at the radio.
// HPE a00134289enw: 6 dBi peak. HPE a50002582enw: 1 dB maximum internal loss.
export const antenna634 = { name: 'AP-ANT-311', peak: 6, loss: 1 }
export const areaColors = { office: '#215de2', warehouse: '#803aad' }
export const areaNames = { office: 'Office', warehouse: 'Warehouse' }
export const useArea = (c) => c.model === 'AP-635' && c.byArea !== false
export const effectiveGain = (cfg, model) =>
  models[model].gain ?? cfg.gain ?? antenna634.peak - antenna634.loss

function roomSpans(p, q, unit) {
  // Width and depth measured to the first wall or floor edge on either side.
  // Use the smaller of two orientations to avoid mistaking a corridor for a hall.
  const lines = [...p.walls, ...edges(p.outline)]
  function span(dx, dy) {
    let lo = Infinity,
      hi = Infinity
    for (const { a, b } of lines) {
      const x = b.x - a.x,
        y = b.y - a.y
      const denom = dx * y - dy * x
      if (Math.abs(denom) < 1e-7) continue
      const aX = a.x - q.x,
        aY = a.y - q.y
      const t = (aX * dy - aY * dx) / denom
      if (t < 0 || t > 1) continue
      const d = (aX * y - aY * x) / denom
      if (d < 0) lo = Math.min(lo, -d)
      else hi = Math.min(hi, d)
    }
    return (hi + lo) / unit
  }
  const d = Math.SQRT1_2
  return [span(1, 0), span(0, 1), span(d, d), span(d, -d)]
}
function estimateArea(p, q) {
  // Prefer explicit labels; a small enclosed office can sit inside a larger
  // storage block. A street address or filename says nothing about a mount.
  let space
  for (const r of p.spaces || []) if (inBox(q, r) && (!space || r.w * r.h < space.w * space.h)) space = r
  if (space) return { area: space.kind, reason: 'Drawing interpreted by AI' }
  const unit = p.ppm || Math.max(p.w, p.h) / 100
  let racks = 0,
    closest = Infinity
  for (const r of p.racks) {
    const edge = { x: clamp(q.x, r.x, r.x + r.w), y: clamp(q.y, r.y, r.y + r.h) }
    const d = distance(q, edge) / unit
    if (d > 10 || p.walls.some((w) => crosses(q, edge, w))) continue
    racks++
    closest = Math.min(closest, d)
  }
  if (racks >= 2 || closest <= 4.5) return { area: 'warehouse', reason: 'Near racking or a storage aisle' }
  const nearby = p.walls.filter((w) => nearLine(q, w) <= unit * 7)
  const partitions =
    nearby.length >= 3 &&
    nearby.some((w) => Math.abs(w.a.x - w.b.x) < Math.abs(w.a.y - w.b.y)) &&
    nearby.some((w) => Math.abs(w.a.x - w.b.x) >= Math.abs(w.a.y - w.b.y))
  // Large receiving or stock rooms may have no rack marks. Require a
  // partitioned building, a measured scale and substantial clear spans.
  if (p.ppm && p.walls.length >= 8 && p.cfg.facility !== 'office') {
    const widths = roomSpans(p, q, unit)
    if (widths.every(Number.isFinite)) {
      const narrowest = Math.min(...widths)
      if (narrowest >= 16 && Math.max(...widths) >= 24 && (!partitions || narrowest >= 22))
        return { area: 'warehouse', reason: 'Large open room · check use' }
      if (nearby.length >= 2 && narrowest <= 10 && Math.max(...widths) <= 18)
        return { area: 'office', reason: 'Small enclosed room' }
    }
  }
  if (partitions) return { area: 'office', reason: 'Nearby room partitions' }
  if (p.cfg.facility === 'office') return { area: 'office', reason: 'Office facility' }
  if (p.racks.length >= 3 || ['warehouse', 'factory', 'cold'].includes(p.cfg.facility))
    return { area: 'warehouse', reason: 'Open floor · check area' }
  return { area: 'office', reason: 'Limited area evidence · check' }
}
export function verticalCable(p, ap) {
  const h = p.cfg.heights
  return h ? equipment(p, ap).height + h.extra : p.cfg.rise
}
export function equipment(p, q, profile = mountProfile(p)) {
  const { area, reason } = q.area ? { area: q.area, reason: 'Area selected manually' } : estimateArea(p, q)
  const model = q.model || (useArea(p.cfg) ? (area === 'warehouse' ? 'AP-634' : 'AP-635') : p.cfg.model)
  return {
    area,
    reason,
    model,
    height: profile[area].height,
    heightSource: profile[area].source,
    heightEstimated: profile[area].estimated,
    gain: effectiveGain(p.cfg, model),
    assumed: model === 'AP-634' && p.cfg.gain == null,
  }
}

// Retain a manual correction at its exact location across future previews.
export function editEquipment(q, field, value) {
  if (field !== 'area' && field !== 'model') return false
  if (value && !(field === 'area' ? Object.hasOwn(areaNames, value) : Object.hasOwn(models, value)))
    return false
  if (value) {
    q[field] = value
    q.locked = true
  } else delete q[field]
  return true
}
export function radio(p) {
  if (!p.ppm) return null
  const c = p.cfg
  // 5.2 GHz log-distance budget. Reciprocal path, weaker direction, isotropic client.
  const base = Math.min(c.power, c.client) - c.margin - 46.77
  const mounts = mountProfile(p)
  const vertical = Math.min(...[mounts.office, mounts.warehouse].map((m) => (m.height - c.device) ** 2))
  const slope = 5 * c.exponent
  // The search radius is an upper bound. Each candidate and survey point
  // still uses its own hardware, including pinned exceptions to a site model.
  const strongest = Math.max(...Object.keys(models).map((model) => effectiveGain(c, model)))
  const reach = (target) => (10 ** ((base + strongest - target) / slope) - vertical) * p.ppm ** 2
  const radius2 = reach(c.target)
  const hardware = new WeakMap()
  function settings(a) {
    let hw = hardware.get(a)
    if (!hw) {
      hw = equipment(p, a, mounts)
      hardware.set(a, hw)
    }
    return hw
  }
  const loss = (a, b) => obstruction(p, a, b, settings(a).height, c.device)
  const predict = (a, b) => {
    const { height, gain } = settings(a)
    const squared = ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / p.ppm ** 2 + (height - c.device) ** 2
    return base + gain - slope * Math.log10(Math.max(1, squared)) - obstruction(p, a, b, height, c.device)
  }
  return { predict, radius2, loss, backupRadius2: reach(c.target - 5) }
}
export function grid(p, res = 76) {
  const frame = bounds(p.outline),
    nx = Math.max(1, Math.ceil((res * frame.w) / Math.max(frame.w, frame.h))),
    ny = Math.max(1, Math.ceil((res * frame.h) / Math.max(frame.w, frame.h)))
  const cells = [],
    dx = frame.w / nx,
    dy = frame.h / ny
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const q = { x: frame.x + (i + 0.5) * dx, y: frame.y + (j + 0.5) * dy, i, j }
      if (allowed(p, q)) cells.push(q)
    }
  return { frame, cells, nx, ny, dx, dy }
}
// Priority areas affect placement, never the denominator of the whole-floor coverage figure.
export function prioritySamples(p, samples) {
  const focused = p.cfg.priority === 'aisles'
  const rowStep = Math.max(samples.dx, samples.dy) * 2
  const marks = focused ? aisleSites(p, rowStep) : []
  const reach = rowStep * rowStep
  for (const q of samples.cells) {
    const marked = p.zones?.some((r) => inBox(q, r))
    const aisle = focused && marks.some((a) => (q.x - a.x) ** 2 + (q.y - a.y) ** 2 <= reach)
    q.priority = marked ? (p.cfg.priority === 'zones' ? 4 : 2.4) : aisle ? 2 : 1
  }
  return samples
}
export function survey(p, res = 90, byMount) {
  const rf = radio(p)
  if (!rf || !p.aps.length) return null
  const samples = prioritySamples(p, grid(p, res))
  let primary = 0,
    secondary = 0
  // Collect footprints during planning so spacing checks use exactly the
  // same samples and radio predictions as the displayed coverage map.
  if (byMount) for (const a of p.aps) byMount.set(a, [])
  for (const [i, q] of samples.cells.entries()) {
    let best = -Infinity,
      count = 0
    for (const a of p.aps) {
      // An obstruction can only reduce the unobstructed path. Once a cell is
      // covered, distant APs cannot contribute to either displayed metric.
      if (count && (a.x - q.x) ** 2 + (a.y - q.y) ** 2 > rf.radius2) continue
      const signal = rf.predict(a, q)
      best = Math.max(best, signal)
      if (signal >= p.cfg.target) {
        count++
        if (byMount) byMount.get(a).push(i)
      }
    }
    q.db = best
    q.count = count
    if (count) primary++
    if (count >= 2) secondary++
  }
  const focus = samples.cells.filter((q) => q.priority > 1)
  const focusCount = focus.filter((q) => q.count >= (p.cfg.redundancy === 'dual' ? 2 : 1)).length
  const n = samples.cells.length
  return n
    ? { ...samples, n, primary, secondary, focusCount, focusTotal: focus.length, gaps: n - primary }
    : null
}
export function percent(n, total) {
  if (!total) return '—'
  return n === total ? '100%' : n / total > 0.999 ? '>99.9%' : Number(((100 * n) / total).toFixed(1)) + '%'
}
// Add centerlines of parallel rack pairs even if the regular grid misses the aisle.
// Work in local across/along axes to make horizontal and vertical racks equivalent.
export function aisleSites(p, step) {
  const sites = []
  for (const vertical of [true, false]) {
    const rows = p.racks
      .filter((r) => r.h >= r.w === vertical)
      .map((r) =>
        vertical
          ? { lo: r.x, hi: r.x + r.w, start: r.y, end: r.y + r.h }
          : { lo: r.y, hi: r.y + r.h, start: r.x, end: r.x + r.w },
      )
      .sort((a, b) => a.lo - b.lo)
    for (const a of rows) {
      const b = rows.find((r) => r.lo > a.hi && Math.min(a.end, r.end) - Math.max(a.start, r.start) > p.ppm)
      if (!b || b.lo - a.hi > p.ppm * p.cfg.spacing) continue
      const mid = (a.hi + b.lo) / 2,
        min = Math.max(a.start, b.start),
        max = Math.min(a.end, b.end)
      const n = Math.max(2, Math.ceil((max - min) / step))
      for (let j = 0; j <= n; j++) {
        const at = min + (j * (max - min)) / n
        sites.push(vertical ? { x: mid, y: at } : { x: at, y: mid })
      }
    }
  }
  return sites
}
// Greedy weighted set cover. A hard cable limit prevents proposing unserviceable
// APs. A second pass removes redundant mounts. Locked APs stay in place.
export function optimize(p, candidateSites) {
  const rf = radio(p)
  if (!rf) throw Error('Confirm the scale first.')
  const { cells, frame } = prioritySamples(p, grid(p, 78))
  const goal = p.cfg.redundancy === 'dual' ? 2 : 1
  if (!cells.length) throw Error('No usable floor samples. Check the boundary and exclusions.')
  const border = edges(p.outline),
    pinned = p.aps.filter((a) => a.locked)
  const picked = [...pinned],
    counts = new Uint16Array(cells.length)
  const reach = Math.min(rf.radius2, (p.ppm * p.cfg.spacing * 0.87) ** 2)
  const coverage = (a, limit) => {
    const values = []
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i]
      if ((q.x - a.x) ** 2 + (q.y - a.y) ** 2 > limit) continue
      const diff = rf.predict(a, q) - p.cfg.target
      if (diff >= 0) values.push({ i, weight: q.priority * (1 + Math.min(diff, 10) * 0.014) })
    }
    return values
  }
  for (const a of pinned) for (const { i } of coverage(a, rf.radius2)) counts[i]++
  const step = Math.max((p.ppm * p.cfg.spacing) / 9, Math.max(frame.w, frame.h) / 42)
  const cols = Math.max(1, Math.ceil(frame.w / step)),
    rows = Math.max(1, Math.ceil(frame.h / step))
  let candidates = [],
    unwired = 0
  const aisles = aisleSites(p, step)
  const options = [...aisles]
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      options.push({ x: frame.x + ((i + 0.5) * frame.w) / cols, y: frame.y + ((j + 0.5) * frame.h) / rows })
    }
  for (const a of options) {
    if (
      mountIssues(p, a, border).length ||
      pinned.some((b) => tooClose(p, a, b)) ||
      p.rooms.some((r) => distance(r, a) < p.ppm * 1.5)
    )
      continue
    const wire = cable(p, a)
    if (wire?.status === 'over') {
      unwired++
      continue
    }
    candidateSites?.push(a)
    const list = coverage(a, reach)
    if (list.length)
      candidates.push({
        a,
        list,
        bias:
          (wire ? 1 - 0.0005 * wire.total : 1) *
          (aisles.includes(a) ? (p.cfg.priority === 'aisles' ? 1.22 : 1.04) : 1),
      })
  }
  const selected = []
  while (candidates.length && picked.length < 160) {
    let best = null,
      score = 0
    for (const c of candidates) {
      let value = 0,
        novel = 0
      for (const { i, weight } of c.list)
        if (counts[i] < goal) {
          value += weight * (counts[i] ? 0.52 : 1)
          novel++
        }
      if (novel && value * c.bias > score) {
        score = value * c.bias
        best = c
      }
    }
    if (!best) break
    picked.push(best.a)
    selected.push(best)
    for (const { i } of best.list) counts[i]++
    candidates = candidates.filter((c) => !tooClose(p, best.a, c.a))
  }
  for (let j = selected.length - 1; j >= 0; j--) {
    const { list } = selected[j]
    if (list.every(({ i }) => counts[i] > goal)) {
      for (const { i } of list) counts[i]--
      selected.splice(j, 1)
    }
  }
  const used = new Set(pinned.map((a) => a.id))
  let next = 1
  const aps = [
    ...pinned,
    ...selected
      .map((s) => s.a)
      .sort((a, b) => Math.round(a.y / step) - Math.round(b.y / step) || a.x - b.x)
      .map((a) => {
        while (used.has(next)) next++
        return { ...a, id: next++ }
      }),
  ]
  return { aps, unwired }
}
