import { area, distance, edges, nearLine, inside, validOutline } from './engine.mjs'

// A room marker on the exterior wall may be off by a few screen pixels.
// Never replace a traced perimeter or discard a teammate's room or layout.
export function usableBoundary(p, path) {
  if (
    !path?.length ||
    path.length > 60 ||
    !path.every(Boolean) ||
    p.manualBoundary ||
    p.aps.length ||
    p.walls.length ||
    p.racks.length ||
    !validOutline(path) ||
    area(path) < 0.025 * p.w * p.h
  )
    return false
  const border = edges(path)
  return p.rooms.every(
    (q) => inside(q, path) || border.some((e) => nearLine(q, e) <= 0.008 * Math.max(p.w, p.h)),
  )
}

// Trace the outside of the largest connected fill. Internal white text
// boxes and other gaps do not split the service area into separate floors.
function perimeter(cells, width, scale) {
  const filled = new Set(cells),
    next = new Map()
  const edge = (i, j) => next.set(i, j)
  for (const i of cells) {
    if (!filled.has(i - width)) edge(i, i + 1)
    if (!filled.has(i + 1)) edge(i + 1, i + width + 1)
    if (!filled.has(i + width)) edge(i + width + 1, i + width)
    if (!filled.has(i - 1)) edge(i + width, i)
  }
  const path = []
  let i = cells[0]
  do {
    if (!next.has(i)) return []
    path.push({ x: (i % width) * scale, y: Math.floor(i / width) * scale })
    const j = next.get(i)
    next.delete(i)
    i = j
  } while (i !== cells[0])
  // Simplify each half separately, keeping corners and projecting runoff
  // from a diagonal wall back to one segment.
  function simplify(points) {
    const segment = { a: points[0], b: points.at(-1) }
    let index = 0,
      error = 1.35 * scale
    for (let n = 1; n < points.length - 1; n++) {
      const d = nearLine(points[n], segment)
      if (d > error) {
        index = n
        error = d
      }
    }
    return index ? [...simplify(points.slice(0, index + 1)), ...simplify(points.slice(index))] : [points[0]]
  }
  let far = 0
  for (let j = 1; j < path.length; j++) if (distance(path[j], path[0]) > distance(path[far], path[0])) far = j
  return [...simplify(path.slice(0, far + 1)), ...simplify([...path.slice(far), path[0]])]
}

// A suggested outline for site drawings where the main building is shaded.
// Decline line art, sheets with several comparable fills and page backgrounds.
export function shadedFloor(p, { data, width: w, height: h }) {
  if (
    p.manualBoundary ||
    p.planPanel ||
    p.suggestions?.enclosed ||
    p.aps.length ||
    p.walls.length ||
    p.racks.length ||
    Math.min(w, h) < 220
  )
    return
  const counts = new Uint32Array(256)
  const neutral = (i) =>
    data[i + 3] > 230 && Math.abs(data[i] - data[i + 1]) < 10 && Math.abs(data[i] - data[i + 2]) < 10
  for (let i = 0; i < data.length; i += 12) if (neutral(i)) counts[data[i]]++
  let tone = 0,
    score = 0
  for (let i = 80; i < 225; i++) {
    const total = counts[i - 1] + counts[i] + counts[i + 1]
    if (total > score) {
      tone = i
      score = total
    }
  }
  if (score * 3 < w * h * 0.045) return
  const step = Math.ceil(Math.max(w, h) / 220)
  const width = Math.floor(w / step),
    height = Math.floor(h / step)
  const cells = new Uint8Array(width * height)
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      let hits = 0
      for (let dy = 0; dy < step; dy += 2)
        for (let dx = 0; dx < step; dx += 2) {
          const i = 4 * ((step * y + dy) * w + step * x + dx)
          if (Math.abs(data[i] - tone) <= 7 && neutral(i)) hits++
        }
      if (hits >= 0.225 * Math.ceil(step / 2) ** 2) cells[y * width + x] = 1
    }
  const adjacent = [1, -1, width, -width]
  // Close narrow partitions then remove narrow projections such as parked
  // trailers and dimension leaders, without filling large exterior setbacks.
  const square = [0, ...adjacent, width + 1, width - 1, -width + 1, -width - 1]
  const grow = (a) =>
    a.map((_, i) => +(i % width > 0 && i % width < width - 1 && square.some((d) => a[i + d])))
  const erode = (a) => a.map((_, i) => +square.every((d) => a[i + d]))
  // Anchor the coarse grid to room markers close to exterior walls.
  for (const room of p.rooms) {
    const x = Math.floor((room.x * w) / p.w / step),
      y = Math.floor((room.y * h) / p.h / step)
    const at = y * width + x
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2 || !square.some((d) => cells[at + d])) continue
    for (const d of square) cells[at + d] = 1
  }
  const closed = erode(erode(grow(grow(cells))))
  const mask = grow(grow(erode(erode(closed))))
  let best = [],
    second = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const group = [i]
    mask[i] = 0
    for (const at of group)
      for (const d of adjacent)
        if (mask[at + d]) {
          group.push(at + d)
          mask[at + d] = 0
        }
    if (group.length > best.length) {
      second = best.length
      best = group
    } else second = Math.max(second, group.length)
  }
  if (
    best.length < width * height * 0.055 ||
    second > best.length * 0.3 ||
    best.length > width * height * 0.72
  )
    return
  const path = perimeter(best, width, (step * p.w) / w)
  if (
    !usableBoundary(p, path) ||
    area(path) > best.length * ((step * p.w) / w) ** 2 * 1.55 ||
    area(path) > 0.85 * p.w * p.h
  )
    return
  return path
}
