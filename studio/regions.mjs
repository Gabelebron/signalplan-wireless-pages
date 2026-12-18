import { traceDimension } from './dimensions.mjs'
import { bounds } from './engine.mjs'

// On dense drawings, locate small isolated glyphs before asking the OCR
// engine to read anything. Racks, hatching and connected walls fall out as
// large components. Work on a copy so tick matching sees the original lines.
export function printedRegions(image, raster, outline) {
  const { width: w, height: h, data } = image,
    box = bounds(outline)
  const ink = new Uint8Array(w * h)
  for (let i = 0; i < ink.length; i++)
    if (data[i * 4 + 3] > 80 && data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 535) ink[i] = 1
  const pieces = []
  const queue = new Int32Array(ink.length)
  const neighbors = [-1, 1, w, -w, w - 1, w + 1, 1 - w, -1 - w]
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue
    let x = w,
      y = h,
      right = 0,
      bottom = 0,
      n = 1
    queue[0] = i
    ink[i] = 0
    for (let j = 0; j < n; j++) {
      const k = queue[j],
        a = k % w,
        b = (k / w) | 0
      if (a < x) x = a
      if (a > right) right = a
      if (b < y) y = b
      if (b > bottom) bottom = b
      for (let t = 0; t < 8; t++) {
        const idx = k + neighbors[t]
        if (ink[idx] && Math.abs((idx % w) - a) <= 1) {
          ink[idx] = 0
          queue[n++] = idx
        }
      }
    }
    if (
      n < 2 ||
      right - x > 50 ||
      bottom - y > 50 ||
      x < box.x ||
      right > box.x + box.w ||
      y < box.y ||
      bottom > box.y + box.h
    )
      continue
    pieces.push({ x, y, right, bottom })
    if (pieces.length > 30000) return []
  }
  const result = []
  for (const vertical of [false, true]) {
    const rows = Array.from({ length: vertical ? w : h }, () => [])
    const symbols = pieces
      .map((r) =>
        vertical
          ? { x: h - 1 - r.bottom, y: r.x, w: r.bottom - r.y + 1, h: r.right - r.x + 1 }
          : { x: r.x, y: r.y, w: r.right - r.x + 1, h: r.bottom - r.y + 1 },
      )
      .sort((a, b) => a.x - b.x)
    for (const r of symbols) rows[r.y].push(r)
    for (const seed of symbols) {
      if (seed.used || seed.h < 5 || seed.h > 36 || seed.w > seed.h * 1.55) continue
      const peers = []
      const pad = Math.max(1, Math.round(seed.h * 0.18))
      for (let y = Math.max(0, seed.y - pad); y <= Math.min(rows.length - 1, seed.y + seed.h + pad); y++)
        for (const a of rows[y]) {
          if (a.x < seed.x || a.used || a.w > seed.h * 1.6 || a.y + a.h > seed.y + seed.h + pad) continue
          if (a.x > seed.x + seed.h * 11) break
          peers.push(a)
        }
      let right = seed.x + seed.w,
        members = []
      for (const a of peers.sort((a, b) => a.x - b.x)) {
        if (a.x - right > Math.max(2, seed.h * 0.78)) break
        members.push(a)
        right = Math.max(right, a.x + a.w)
      }
      if (members.filter((a) => a.h >= seed.h * 0.68).length < 2 || right - seed.x < 1.8 * seed.h) continue
      const top = Math.min(...members.map((a) => a.y)),
        bottom = Math.max(...members.map((a) => a.y + a.h))
      const cx = (seed.x + right) / 2,
        cy = (top + bottom) / 2
      const r = {
        vertical,
        x: vertical ? cy : cx,
        y: vertical ? h - cx : cy,
        w: right - seed.x,
        h: bottom - top,
      }
      // Check for the dimension stroke and two centered extension marks.
      // The printed length itself is read later by the OCR engine.
      const ref = traceDimension(raster, { ...r, h: r.h * 1.25 })
      if (!ref || r.w / r.h > 7.5) continue
      for (const a of members) a.used = true
      result.push(r)
      if (result.length > 150) return []
    }
  }
  return result
}

// Place all candidate text horizontally with a white gutter. Keep the
// original coordinates for dimension matching, including rotated captions.
const cols = 4,
  cellWidth = 310,
  cellHeight = 52
export function regionSheet(source, regions) {
  const canvas = document.createElement('canvas')
  canvas.width = cols * cellWidth
  canvas.height = Math.ceil(regions.length / cols) * cellHeight
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (const [i, r] of regions.entries()) {
    const factor = Math.min(20 / r.h, (cellWidth - 34) / r.w)
    ctx.save()
    ctx.translate(((i % cols) + 0.5) * cellWidth, (Math.floor(i / cols) + 0.5) * cellHeight)
    ctx.scale(factor, factor)
    if (r.vertical) ctx.rotate(Math.PI / 2)
    const rw = (r.vertical ? r.h : r.w) + 2,
      rh = (r.vertical ? r.w : r.h) + 2
    ctx.drawImage(source, r.x - rw / 2, r.y - rh / 2, rw, rh, -rw / 2, -rh / 2, rw, rh)
    ctx.restore()
  }
  return canvas
}
export function regionLabel(regions, left, right, top, bottom, label) {
  const cell = (x, y) => Math.floor(x / cellWidth) + cols * Math.floor(y / cellHeight)
  const index = cell(left, top)
  if (index !== cell(right, bottom) || !regions[index]) return null
  const r = regions[index]
  return { ...r, h: r.h * 1.25, label }
}
